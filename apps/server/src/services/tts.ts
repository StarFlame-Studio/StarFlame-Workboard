import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { logger } from '../logger.js'
import { HttpError } from '../lib/http.js'
import { DEFAULT_TTS_VOICE, ERROR_CODE } from '@starflame/shared'

/**
 * 本地 Edge-TTS 合成服务
 *
 * 通过本机的 edge-tts（Python 包，走微软 Edge 在线语音）把文本合成 mp3。
 * 设计要点：
 *  - 合成结果按「音色 + 语速 + 音量 + 音调 + 文本」哈希落盘缓存，重复请求直接命中，
 *    既省上游调用又让大屏反复播放同一句话没有额外延迟。
 *  - 用信号量限制同时运行的 edge-tts 进程数，避免并发一多把 CPU/网络打满。
 *  - 先写 .tmp 再原子 rename，并发生成同一句时不会读到半截文件。
 *  - 命令行参数一律以数组形式传给 spawn（不走 shell），且音色做白名单校验，杜绝参数注入。
 */

/** edge-tts 可执行文件；可用环境变量覆盖（部署到别的机器/别的 venv 时用） */
const EDGE_BIN = process.env.TTS_EDGE_BIN || '/opt/starflame-edge-tts/venv/bin/edge-tts'
/** 缓存目录；默认放在系统临时目录下，可用环境变量覆盖 */
const CACHE_DIR = process.env.TTS_CACHE_DIR || path.join(tmpdir(), 'starflame-tts-cache')
/** 单次合成文本上限（字符） */
const MAX_TEXT = Number(process.env.TTS_MAX_TEXT || 1000)
/** 单次请求最长等待时间（毫秒） */
const TIMEOUT_MS = Number(process.env.TTS_TIMEOUT_MS || 30000)
/** 同时运行的最大 edge-tts 进程数 */
const MAX_CONCURRENCY = Math.max(1, Number(process.env.TTS_MAX_CONCURRENCY || 3))
/** 缓存总量上限（字节），超出后按最久未访问清理 */
const CACHE_MAX_BYTES = Number(process.env.TTS_CACHE_MAX_BYTES || 200 * 1024 * 1024)
/** 默认音色：云希（男声，活泼阳光，适合课堂播报） */
const DEFAULT_VOICE = process.env.TTS_DEFAULT_VOICE || DEFAULT_TTS_VOICE

/** 允许的音色名：字母数字和连字符，例如 zh-CN-YunxiNeural */
const VOICE_RE = /^[A-Za-z0-9-]{2,48}$/

export interface TtsOptions {
  text: string
  /** 音色，默认 TTS_DEFAULT_VOICE */
  voice?: string
  /** 语速百分比，范围 -50~+100，默认 0 */
  rate?: number
  /** 音量百分比，范围 -100~+100，默认 0 */
  volume?: number
  /** 音调（Hz），范围 -100~+100，默认 0 */
  pitch?: number
}

export interface TtsResult {
  filePath: string
  /** 是否命中磁盘缓存 */
  cached: boolean
}

let cacheReady = false
let addedSincePrune = 0

async function ensureCacheDir(): Promise<void> {
  if (cacheReady) return
  await mkdir(CACHE_DIR, { recursive: true })
  cacheReady = true
}

/** 把数字钳制为整数并限制在范围内；非数字返回 0 */
function clampInt(value: number | undefined, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** 百分比带符号字符串，例如 +20% / -10% / +0% */
function pct(value: number): string {
  return (value >= 0 ? '+' : '') + value + '%'
}

/** 频率偏移，例如 +0Hz / -20Hz */
function hz(value: number): string {
  return (value >= 0 ? '+' : '') + value + 'Hz'
}

function normalizeVoice(voice: string | undefined): string {
  const v = (voice || DEFAULT_VOICE).trim()
  if (!VOICE_RE.test(v)) {
    throw new HttpError(400, ERROR_CODE.BAD_REQUEST, '音色参数不合法')
  }
  return v
}

function normalizeText(text: string): string {
  const t = (text ?? '').replace(/\r\n/g, '\n').trim()
  if (!t) throw new HttpError(400, ERROR_CODE.BAD_REQUEST, '朗读文本不能为空')
  if (t.length > MAX_TEXT) {
    throw new HttpError(400, ERROR_CODE.BAD_REQUEST, `朗读文本过长（最多 ${MAX_TEXT} 字）`)
  }
  return t
}

function cacheKey(opts: Required<Pick<TtsOptions, 'text' | 'voice' | 'rate' | 'volume' | 'pitch'>>): string {
  const raw = [opts.voice, opts.rate, opts.volume, opts.pitch, opts.text].join('\u0000')
  return createHash('sha256').update(raw).digest('hex')
}

/** 简单信号量 */
class Semaphore {
  private readonly max: number
  private active = 0
  private readonly queue: Array<() => void> = []
  constructor(max: number) {
    this.max = max
  }
  private acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active += 1
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => this.queue.push(resolve))
  }
  private release(): void {
    this.active -= 1
    const next = this.queue.shift()
    if (next) {
      this.active += 1
      next()
    }
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire()
    try {
      return await fn()
    } finally {
      this.release()
    }
  }
}

const semaphore = new Semaphore(MAX_CONCURRENCY)

/** 运行 edge-tts，把音频写到 outPath */
function runEdgeTts(voice: string, text: string, rate: number, volume: number, pitch: number, outPath: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // 用 --key=value 形式传参：argparse 会把 "-10%" 这类以负号开头的值误当成选项，
    // 合并写法可避免「expected one argument」错误（文本本身以 '-' 开头时也安全）。
    const args = [
      '--voice=' + voice,
      '--rate=' + pct(rate),
      '--volume=' + pct(volume),
      '--pitch=' + hz(pitch),
      '--text=' + text,
      '--write-media=' + outPath,
    ]
    let stderr = ''
    let child
    try {
      child = spawn(EDGE_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    } catch (err) {
      reject(err)
      return
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new HttpError(504, ERROR_CODE.INTERNAL, '语音合成超时'))
    }, TIMEOUT_MS)

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
      if (stderr.length > 4000) stderr = stderr.slice(-4000)
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('edge-tts 退出码 ' + code + (stderr ? ': ' + stderr.trim() : '')))
    })
  })
}

/** 合成（带缓存）。调用方拿到的 filePath 可直接 res.sendFile */
export async function synthesize(options: TtsOptions): Promise<TtsResult> {
  const text = normalizeText(options.text)
  const voice = normalizeVoice(options.voice)
  const rate = clampInt(options.rate, -50, 100)
  const volume = clampInt(options.volume, -100, 100)
  const pitch = clampInt(options.pitch, -100, 100)

  await ensureCacheDir()
  const key = cacheKey({ text, voice, rate, volume, pitch })
  const filePath = path.join(CACHE_DIR, key + '.mp3')

  if (existsSync(filePath)) {
    const info = await stat(filePath).catch(() => null)
    if (info && info.size > 0) return { filePath, cached: true }
  }

  await semaphore.run(async () => {
    // 排队期间可能已被另一个请求生成
    if (existsSync(filePath)) {
      const info = await stat(filePath).catch(() => null)
      if (info && info.size > 0) return
    }
    const tmpPath = filePath + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp'
    try {
      await runEdgeTts(voice, text, rate, volume, pitch, tmpPath)
      const info = await stat(tmpPath).catch(() => null)
      if (!info || info.size === 0) throw new Error('edge-tts 未生成有效音频')
      await rename(tmpPath, filePath)
    } catch (err) {
      await unlink(tmpPath).catch(() => {})
      if (err instanceof HttpError) throw err
      const message = err instanceof Error ? err.message : String(err)
      // 常见：找不到可执行文件 / 无法访问微软服务
      logger.error({ err, voice }, 'Edge-TTS 合成失败')
      throw new HttpError(502, ERROR_CODE.INTERNAL, '语音合成失败：' + message)
    }
  })

  addedSincePrune += 1
  if (addedSincePrune >= 200) {
    addedSincePrune = 0
    void pruneCache()
  }

  return { filePath, cached: false }
}

/** 按最久未访问时间清理缓存，把总量压到上限以下 */
export async function pruneCache(): Promise<void> {
  try {
    const entries = await readdir(CACHE_DIR, { withFileTypes: true })
    const files: Array<{ p: string; size: number; atime: number }> = []
    let total = 0
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.mp3')) continue
      const p = path.join(CACHE_DIR, e.name)
      const info = await stat(p).catch(() => null)
      if (!info) continue
      total += info.size
      files.push({ p, size: info.size, atime: info.atimeMs })
    }
    if (total <= CACHE_MAX_BYTES) return
    files.sort((a, b) => a.atime - b.atime)
    for (const f of files) {
      if (total <= CACHE_MAX_BYTES) break
      await unlink(f.p).catch(() => {})
      total -= f.size
    }
  } catch (err) {
    logger.warn({ err }, 'TTS 缓存清理失败')
  }
}

export interface VoiceInfo {
  name: string
  gender: string
  locale: string
  /** 风格标签，例如 News / Novel */
  styles: string
  /** 音色个性，例如 Warm / Lively */
  personality: string
}

let voicesCache: { at: number; list: VoiceInfo[] } | null = null
const VOICES_TTL_MS = 24 * 60 * 60 * 1000

/** 列出可用音色（默认带内存缓存，一天刷新一次） */
export async function listVoices(force = false): Promise<VoiceInfo[]> {
  if (!force && voicesCache && Date.now() - voicesCache.at < VOICES_TTL_MS) return voicesCache.list
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(EDGE_BIN, ['--list-voices'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('列举音色超时'))
    }, TIMEOUT_MS)
    child.stdout?.on('data', (c: Buffer) => (out += c.toString()))
    child.stderr?.on('data', (c: Buffer) => (err += c.toString()))
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error('edge-tts --list-voices 退出码 ' + code + (err ? ': ' + err.trim() : '')))
    })
  })

  const list: VoiceInfo[] = []
  for (const line of output.split('\n')) {
    // 每行形如：zh-CN-YunxiNeural  Male  Novel  Lively, Sunshine
    const cols = line.trim().split(/\s{2,}/)
    if (cols.length >= 2 && /^[A-Za-z0-9-]+Neural$/.test(cols[0] ?? '')) {
      const name = cols[0]!
      list.push({
        name,
        gender: cols[1] ?? '',
        locale: name.slice(0, name.indexOf('-') + 3),
        styles: cols[2] ?? '',
        personality: cols[3] ?? '',
      })
    }
  }
  voicesCache = { at: Date.now(), list }
  return list
}

/** 供健康检查/诊断：edge-tts 是否可用 */
export function edgeBinPath(): string {
  return EDGE_BIN
}

export function edgeBinExists(): boolean {
  return existsSync(EDGE_BIN)
}

export const ttsDefaults = {
  voice: DEFAULT_VOICE,
  maxText: MAX_TEXT,
  cacheDir: CACHE_DIR,
  maxConcurrency: MAX_CONCURRENCY,
}
