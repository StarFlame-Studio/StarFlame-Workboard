import { apiBase } from './api'

/**
 * 通知朗读：把通知文字交给服务端本地 Edge-TTS 合成 mp3，再用 <audio> 播放。
 *
 * - 串行队列：多条通知同时到达时按顺序播报，不叠音。
 * - 只保留一个播放实例；新通知到来会打断上一条（stopNoticeSpeech 清空队列）。
 * - 合成走 /api/tts，参数（音色）来自设置。合成失败静默降级，不影响正常弹窗。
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
  }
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
