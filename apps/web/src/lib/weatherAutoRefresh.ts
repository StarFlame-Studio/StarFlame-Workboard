/**
 * 天气自动刷新调度。
 *
 * 服务端对同一地区 60 分钟内只向上游取一次数，自动刷新因此放在 61 分钟：
 * 既保证每小时能看到一次真实更新，又不会每次都撞在服务端缓存的边界上
 * （卡着 60 分钟整点触发时，缓存常常还差几百毫秒才过期，实际要拖到下一次才更新）。
 *
 * 用 setTimeout 在每次请求结束后重排，而不是 setInterval：某一次请求卡住、
 * 失败或页面被系统挂起，都不会像 setInterval 那样让后续刷新整体错位或丢失。
 * 失败时 5 分钟后再试；页面重新可见、从往返缓存恢复或网络恢复时，
 * 距上次成功超过 15 分钟就立即补刷一次，避免「切回来还是旧天气」。
 */
const AUTO_REFRESH_MS = 61 * 60 * 1000
const RETRY_MS = 5 * 60 * 1000
const RESUME_MS = 15 * 60 * 1000

/**
 * 启动自动刷新，返回停止函数。
 *
 * refresh(fresh) 需要返回是否成功：成功按整点间隔重排，失败 5 分钟后重试。
 * fresh 为 true 时请求会带 `fresh=1`，让浏览器与服务端都跳过缓存再问一次上游
 * （服务端仍受「同一地区 60 分钟只打一次和风」的限制）。
 */
export function startWeatherAutoRefresh(refresh: (fresh: boolean) => Promise<boolean>): () => void {
  let timer: number | undefined
  let lastOkAt = 0
  let disposed = false
  let running = false

  function schedule(delay: number): void {
    if (disposed) return
    if (timer !== undefined) window.clearTimeout(timer)
    timer = window.setTimeout(() => void run(true), delay)
  }

  async function run(fresh: boolean): Promise<void> {
    if (disposed || running) return
    running = true
    try {
      const ok = await refresh(fresh)
      if (ok) lastOkAt = Date.now()
      schedule(ok ? AUTO_REFRESH_MS : RETRY_MS)
    } finally {
      running = false
    }
  }

  function onResume(): void {
    if (disposed || running) return
    if (document.visibilityState !== 'visible') return
    // 从未成功过（首次请求失败）或已经隔了 15 分钟以上，立刻补一次
    if (lastOkAt > 0 && Date.now() - lastOkAt < RESUME_MS) return
    schedule(0)
  }

  document.addEventListener('visibilitychange', onResume)
  window.addEventListener('pageshow', onResume)
  window.addEventListener('online', onResume)
  schedule(AUTO_REFRESH_MS)

  return () => {
    disposed = true
    if (timer !== undefined) window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', onResume)
    window.removeEventListener('pageshow', onResume)
    window.removeEventListener('online', onResume)
  }
}
