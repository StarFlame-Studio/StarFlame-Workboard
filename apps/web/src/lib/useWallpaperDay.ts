import { onMounted, onUnmounted, ref } from 'vue'
import { localWallpaperDate } from './wallpaperSources'

/** Refresh long-running boards at the local day boundary and after wake/resume. */
export function useWallpaperDay() {
  const day = ref(localWallpaperDate(new Date()))
  let timer: number | undefined
  function refresh(): void {
    window.clearTimeout(timer)
    const now = new Date()
    day.value = localWallpaperDate(now)
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    timer = window.setTimeout(refresh, Math.max(50, midnight.getTime() - now.getTime() + 50))
  }
  onMounted(() => {
    refresh()
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
  })
  onUnmounted(() => {
    window.clearTimeout(timer)
    window.removeEventListener('pageshow', refresh)
    document.removeEventListener('visibilitychange', refresh)
  })
  return day
}
