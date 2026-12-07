/**
 * 长按识别（指针事件，触屏与鼠标通用）。
 *
 * 看板要求「长按任意小卡片 3 秒进入编辑模式」：手指/鼠标按住不动满 3 秒才算，
 * 中途抬手、移开或被打断（来电、切后台）都取消，避免正常点按与滑动被误判。
 */
export const LONG_PRESS_MS = 3000
/** 按住期间允许的抖动（像素），超过就认为用户在滚动页面 */
const MOVE_TOLERANCE = 10

export interface LongPressHandlers {
  onPointerdown: (event: PointerEvent) => void
  onPointermove: (event: PointerEvent) => void
  onPointerup: () => void
  onPointerleave: () => void
  onPointercancel: () => void
  onContextmenu: (event: Event) => void
}

export function useLongPress(onLongPress: () => void, duration = LONG_PRESS_MS): LongPressHandlers {
  let timer: number | undefined
  let startX = 0
  let startY = 0

  function stop(): void {
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timer = undefined
    }
  }

  return {
    onPointerdown(event: PointerEvent) {
      if (event.button !== 0) return
      stop()
      startX = event.clientX
      startY = event.clientY
      timer = window.setTimeout(() => {
        timer = undefined
        onLongPress()
      }, duration)
    },
    onPointermove(event: PointerEvent) {
      if (timer === undefined) return
      if (Math.hypot(event.clientX - startX, event.clientY - startY) > MOVE_TOLERANCE) stop()
    },
    onPointerup: stop,
    onPointerleave: stop,
    onPointercancel: stop,
    // 触屏长按会弹系统菜单（图片另存、复制等），会打断计时
    onContextmenu(event: Event) {
      if (timer !== undefined) event.preventDefault()
    },
  }
}
