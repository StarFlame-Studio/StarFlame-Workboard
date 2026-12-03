/**
 * 前端诊断日志（反馈时可选附带）
 *
 * 只在内存里保留最近一小段运行记录，不落盘、不上传，除非用户自己勾选「附加诊断日志」。
 * 收集内容刻意排除任何凭据：不含设备令牌、账号密码、Cookie，联系方式也只由用户主动填写。
 */
import { DEVICE_TOKEN_STORAGE_KEY } from '@starflame/shared'

export type DiagnosticLevel = 'error' | 'warn' | 'info'

interface DiagnosticEntry {
  at: number
  level: DiagnosticLevel
  scope: string
  message: string
}

/** 环形缓冲上限：够看清「报错前后发生了什么」，又不至于把日志撑爆 */
const MAX_ENTRIES = 120
const MAX_MESSAGE_CHARS = 400
/** 最终提交给服务端的上限（服务端 schema 也按 40k 校验） */
const MAX_LOG_CHARS = 32_000

const entries: DiagnosticEntry[] = []
let installed = false

function clip(text: string, max = MAX_MESSAGE_CHARS): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

function describe(value: unknown): string {
  if (value instanceof Error) {
    const head = value.name && value.name !== 'Error' ? `${value.name}: ${value.message}` : value.message
    const stack = value.stack?.split('\n').slice(1, 4).map((line) => line.trim()).join(' ⏎ ') ?? ''
    return stack ? `${head} ⏎ ${stack}` : head
  }
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export function pushDiagnostic(level: DiagnosticLevel, scope: string, message: unknown): void {
  entries.push({ at: Date.now(), level, scope, message: clip(describe(message)) })
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
}

export function clearDiagnostics(): void {
  entries.length = 0
}

/** 在 bootstrap 里尽早调用一次；重复调用无副作用 */
export function installDiagnostics(): void {
  if (installed || typeof window === 'undefined') return
  installed = true

  const originalError = console.error.bind(console)
  const originalWarn = console.warn.bind(console)
  console.error = (...args: unknown[]) => {
    pushDiagnostic('error', 'console', args.map(describe).join(' '))
    originalError(...args)
  }
  console.warn = (...args: unknown[]) => {
    pushDiagnostic('warn', 'console', args.map(describe).join(' '))
    originalWarn(...args)
  }

  window.addEventListener('error', (event) => {
    const source = event.filename ? `${event.filename}:${event.lineno}` : 'unknown'
    pushDiagnostic('error', 'window', `${event.message} @ ${source}`)
  })
  window.addEventListener('unhandledrejection', (event) => {
    pushDiagnostic('error', 'promise', describe(event.reason))
  })
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageBytes(): number {
  try {
    let total = 0
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (!key) continue
      total += key.length + (localStorage.getItem(key)?.length ?? 0)
    }
    return total * 2
  } catch {
    return -1
  }
}

function pretty(value: string | null): string {
  if (!value) return '—'
  return value.replace(/^"|"$/g, '')
}

/** 把时间戳写成「+12.3s」这种相对量，比绝对时间更好读时序 */
function relative(at: number, base: number): string {
  const delta = (at - base) / 1000
  const sign = delta >= 0 ? '+' : ''
  return `${sign}${delta.toFixed(1)}s`
}

export interface DiagnosticExtra {
  /** 追加在开头的定位信息，例如服务器地址、连接方式 */
  [label: string]: string | undefined
}

/**
 * 生成可直接贴进反馈的纯文本日志。
 * extra 里的空值会被跳过，方便调用方按条件传入。
 */
export function buildDiagnosticLog(extra: DiagnosticExtra = {}): string {
  const now = new Date()
  const lines: string[] = []
  lines.push('=== 星焰作业板诊断日志 ===')
  lines.push(`时间 ${now.toISOString()}（${Intl.DateTimeFormat().resolvedOptions().timeZone}）`)

  for (const [label, value] of Object.entries(extra)) {
    if (value) lines.push(`${label} ${value}`)
  }

  const viewport = `${window.innerWidth}×${window.innerHeight}`
  lines.push(`视口 ${viewport} @${window.devicePixelRatio}x`)
  lines.push(`语言 ${navigator.language}${navigator.onLine ? '' : '（离线）'}`)
  lines.push(`主题 外观=${pretty(readStorage('sf.themeMode'))} 卡片=${pretty(readStorage('sf.setting.theme.card'))}`)
  lines.push(`存储 已用 ${(storageBytes() / 1024).toFixed(1)} KiB`)
  lines.push(`设备令牌 ${readStorage(DEVICE_TOKEN_STORAGE_KEY) ? '已绑定（内容略）' : '未绑定'}`)
  lines.push(`UA ${navigator.userAgent}`)

  const base = entries[0]?.at ?? now.getTime()
  lines.push('--- 最近事件 ---')
  if (entries.length === 0) {
    lines.push('（本次运行没有记录到错误或警告）')
  } else {
    for (const entry of entries) {
      const clock = new Date(entry.at).toTimeString().slice(0, 8)
      lines.push(`[${clock} ${relative(entry.at, base)}] ${entry.level.toUpperCase()} ${entry.scope} ${entry.message}`)
    }
  }

  const text = lines.join('\n')
  return text.length > MAX_LOG_CHARS ? `${text.slice(0, MAX_LOG_CHARS)}\n…（日志过长已截断）` : text
}

/** 给界面显示「大约多少 KB」，避免用户不知道勾选后提交了什么 */
export function estimateDiagnosticSize(extra: DiagnosticExtra = {}): number {
  return new TextEncoder().encode(buildDiagnosticLog(extra)).length
}

export function diagnosticEntryCount(): number {
  return entries.length
}
