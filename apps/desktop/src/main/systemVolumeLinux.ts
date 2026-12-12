import { execFile } from 'node:child_process'

/**
 * Linux 系统主音量：PipeWire（wpctl）→ PulseAudio（pactl）→ ALSA（amixer）三级回退。
 *
 * 和 Windows 版一样，任何一步失败都静默返回 null/false，调用方据此跳过压低音量，
 * 不影响朗读本身。命令都带超时，避免音频服务无响应时拖住课堂朗读。
 */

const TIMEOUT_MS = 3000

interface CommandResult {
  ok: boolean
  out: string
}

function run(command: string, args: string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: TIMEOUT_MS }, (error, stdout) => {
      resolve({ ok: !error, out: String(stdout || '').trim() })
    })
  })
}

function clamp(level: number): number {
  return Math.max(0, Math.min(100, Math.round(level)))
}

/** 读取系统主音量（0~100）；三种后端都不可用时返回 null */
export async function getLinuxSystemVolume(): Promise<number | null> {
  const wpctl = await run('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'])
  if (wpctl.ok) {
    const match = /Volume:\s*([0-9.]+)/.exec(wpctl.out)
    if (match) {
      const value = Number(match[1])
      if (Number.isFinite(value)) return clamp(value * 100)
    }
  }

  const pactl = await run('pactl', ['get-sink-volume', '@DEFAULT_SINK@'])
  if (pactl.ok) {
    const match = /(\d+)%/.exec(pactl.out)
    if (match) return clamp(Number(match[1]))
  }

  const amixer = await run('amixer', ['get', 'Master'])
  if (amixer.ok) {
    const match = /\[(\d+)%\]/.exec(amixer.out)
    if (match) return clamp(Number(match[1]))
  }

  return null
}

/** 设置系统主音量（0~100）；成功返回 true */
export async function setLinuxSystemVolume(level: number): Promise<boolean> {
  const target = clamp(level)

  const wpctl = await run('wpctl', ['set-volume', '@DEFAULT_AUDIO_SINK@', (target / 100).toFixed(2)])
  if (wpctl.ok) return true

  const pactl = await run('pactl', ['set-sink-volume', '@DEFAULT_SINK@', target + '%'])
  if (pactl.ok) return true

  const amixer = await run('amixer', ['set', 'Master', target + '%'])
  return amixer.ok
}
