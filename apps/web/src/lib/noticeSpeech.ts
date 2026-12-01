import { apiBase } from './api'
import { duckSystemVolume, restoreSystemVolume } from './systemVolume'

/**
 * 通知朗读：把通知文字交给服务端本地 Edge-TTS 合成 mp3，再用 <audio> 播放。
 *
 * - 串行队列：多条通知同时到达时按顺序播报，不叠音。
 * - 只保留一个播放实例；新通知到来会打断上一条（stopNoticeSpeech 清空队列）。
 * - 合成走 /api/tts，参数（音色）来自设置。合成失败静默降级，不影响正常弹窗。
 * - 桌面端朗读期间会把系统音量压到设定值（上课 40%、下课后 70%），读完恢复原音量；
 *   策略由页面通过 setSystemVolumePolicy 注入，网页端没有该能力时自动跳过。
 */

export interface SpeakNoticeOptions {
  text: string
  voice: string
  /** 0~1 音量 */
  volume?: number
  /** 语速百分比，如 -10 表示慢 10% */
  rate?: number
}

interface QueueItem {
  text: string
  voice: string
  volume: number
  rate?: number
}

const queue: QueueItem[] = []
/** 朗读时的系统音量策略：返回 null 表示这次不调整音量 */
let volumePolicy: (() => { level: number } | null) | null = null
let playing = false
let audioEl: HTMLAudioElement | null = null
/** 每次打断递增，用于丢弃过期的异步合成结果 */
let generation = 0

function buildUrl(item: QueueItem): string {
  const params = new URLSearchParams()
  params.set('text', item.text)
  params.set('voice', item.voice)
  if (typeof item.rate === 'number' && item.rate !== 0) params.set('rate', String(item.rate))
  // 音量直接在合成端做增益：iOS Safari 及部分 WebView 会忽略 <audio>.volume，
  // 只有把音量烘进音频才能保证设置真实生效。0~1 映射到 Edge-TTS 的 -100~0。
  const gain = Math.max(0, Math.min(1, item.volume))
  if (gain < 0.999) params.set('volume', String(Math.round((gain - 1) * 100)))
  return apiBase + '/tts?' + params.toString()
}

function play(url: string, gen: number): Promise<void> {
  return new Promise((resolve) => {
    if (gen !== generation) {
      resolve()
      return
    }
    const el = new Audio(url)
    audioEl = el
    const done = (): void => {
      el.onended = null
      el.onerror = null
      if (audioEl === el) audioEl = null
      resolve()
    }
    el.onended = done
    el.onerror = done
    el.play().catch(done)
  })
}

async function pump(): Promise<void> {
  if (playing) return
  playing = true
  try {
    while (queue.length > 0) {
      const item = queue.shift() as QueueItem
      const gen = generation
      if (gen !== generation) break
      const policy = volumePolicy?.()
      if (policy) await duckSystemVolume(policy.level)
      try {
        const res = await fetch(buildUrl(item))
        if (!res.ok) continue
        const blob = await res.blob()
        if (gen !== generation) continue
        const objUrl = URL.createObjectURL(blob)
        await play(objUrl, gen)
        URL.revokeObjectURL(objUrl)
      } catch {
        // 合成/播放失败：跳过这一条，继续后续
      }
    }
  } finally {
    playing = false
    audioEl = null
    // 队列播完（或被 stopNoticeSpeech 打断）都要把系统音量恢复成朗读之前的
    await restoreSystemVolume()
  }
}

/**
 * 设置朗读时的系统音量策略（页面在设置就绪后调用一次即可）。
 * 传 null 关闭自动调整音量。策略在每条通知开始播报前求值，所以上课/下课切换能即时生效。
 */
export function setSystemVolumePolicy(policy: (() => { level: number } | null) | null): void {
  volumePolicy = policy
}

/** 打断当前播报并清空队列 */
export function stopNoticeSpeech(): void {
  generation += 1
  queue.length = 0
  if (audioEl) {
    try {
      audioEl.pause()
    } catch {
      // 忽略
    }
    audioEl = null
  }
}

/** 把一条通知加入朗读队列（自动排队、去重不必要） */
export function speakNotice(options: SpeakNoticeOptions): void {
  const text = (options.text || '').trim()
  if (!text) return
  queue.push({ text, voice: options.voice, volume: options.volume ?? 0.7, rate: options.rate })
  void pump()
}
