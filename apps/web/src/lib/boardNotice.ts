/**
 * 看板底部提示条（与离线提示共用 BoardPage 的 snackbar）。
 * 目前用于「WebGL 不可用，液态玻璃回退到 SVG」这类一次性通知。
 * 其它页面没注册监听时静默忽略。
 */
type BoardNoticeListener = (text: string, color?: string, durationMs?: number) => void

let listener: BoardNoticeListener | null = null

export function setBoardNotice(fn: BoardNoticeListener | null): void {
  listener = fn
}

export function showBoardNotice(text: string, color = 'warning', durationMs?: number): void {
  try {
    listener?.(text, color, durationMs)
  } catch {
    // 提示失败不影响主流程
  }
}
