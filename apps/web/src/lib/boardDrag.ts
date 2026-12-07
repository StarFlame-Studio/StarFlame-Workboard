/**
 * 看板布局编辑模式的拖拽引擎（纯指针事件，不依赖 HTML5 DnD）。
 *
 * 一体机是触摸屏，浏览器的原生拖拽（draggable）在触屏上要么不触发、要么和
 * 页面滚动打架，所以这里统一用 pointer 事件自己实现：
 * - 拖拽把手 / 组件库条目 `pointerdown` 时调用 beginBoardDrag；
 * - 移动超过阈值才算「开始拖」，否则当普通点击处理（组件库点一下就是添加）；
 * - 落点用 elementFromPoint 找 `[data-card-key]`，所以组件库和卡片分属不同
 *   组件也能互相投放；
 * - 拖拽期间 ghost 由页面统一渲染（pointer-events: none，不会挡住落点探测）。
 */
import { reactive } from 'vue'

export type BoardDragKind = 'card' | 'library'

export interface BoardDragState {
  active: boolean
  /** 是否已经移动超过阈值（决定是否渲染 ghost、是否在松手时触发 onDrop） */
  moved: boolean
  kind: BoardDragKind
  key: string
  label: string
  /** 当前指针下方的卡片 key；null 表示空白处（松手 = 排到末尾） */
  overKey: string | null
  x: number
  y: number
}

export const boardDrag = reactive<BoardDragState>({
  active: false,
  moved: false,
  kind: 'card',
  key: '',
  label: '',
  overKey: null,
  x: 0,
  y: 0,
})

/** 移动多少像素才算拖拽（低于它按点击处理） */
const MOVE_THRESHOLD = 6

let startX = 0
let startY = 0
let onDrop: ((toKey: string | null) => void) | null = null
let droppedAt = 0

/**
 * 刚刚是否真的拖动过。
 *
 * 组件库条目既要能拖、也要能点：按下时统一开始拖拽，没移动就松手是「点击」。
 * 如果用户把条目拖了一圈又放回原地，浏览器仍会在该元素上补一个 click，
 * 这里用它把那次 click 吞掉，避免同一次操作既拖又点、卡片被加两遍。
 */
export function draggedRecently(): boolean {
  return Date.now() - droppedAt < 400
}

function findCardKey(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y)
  const item = el?.closest('[data-card-key]') as HTMLElement | null
  return item?.dataset.cardKey ?? null
}

function cleanup(): void {
  window.removeEventListener('pointermove', handleMove)
  window.removeEventListener('pointerup', handleUp)
  window.removeEventListener('pointercancel', handleCancel)
  window.removeEventListener('keydown', handleKey)
}

function reset(): void {
  boardDrag.active = false
  boardDrag.moved = false
  boardDrag.overKey = null
  boardDrag.key = ''
  boardDrag.label = ''
  onDrop = null
}

function handleMove(event: PointerEvent): void {
  if (!boardDrag.active) return
  if (!boardDrag.moved) {
    if (Math.hypot(event.clientX - startX, event.clientY - startY) < MOVE_THRESHOLD) return
    boardDrag.moved = true
  }
  boardDrag.x = event.clientX
  boardDrag.y = event.clientY
  boardDrag.overKey = findCardKey(event.clientX, event.clientY)
  // 阻止触屏把拖拽当成滚动
  if (event.cancelable) event.preventDefault()
}

function handleUp(event: PointerEvent): void {
  const drop = onDrop
  const wasMoved = boardDrag.moved
  const to = wasMoved ? findCardKey(event.clientX, event.clientY) : null
  if (wasMoved) droppedAt = Date.now()
  cleanup()
  reset()
  if (wasMoved && drop) drop(to)
}

function handleCancel(): void {
  cleanup()
  reset()
}

function handleKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') handleCancel()
}

export interface BoardDragOptions {
  kind: BoardDragKind
  key: string
  label: string
  /** 松手且确实拖动过时调用；toKey 为 null 表示拖到了空白处 */
  onDrop: (toKey: string | null) => void
}

export function beginBoardDrag(event: PointerEvent, options: BoardDragOptions): void {
  if (boardDrag.active) return
  boardDrag.active = true
  boardDrag.moved = false
  boardDrag.kind = options.kind
  boardDrag.key = options.key
  boardDrag.label = options.label
  boardDrag.overKey = null
  boardDrag.x = event.clientX
  boardDrag.y = event.clientY
  startX = event.clientX
  startY = event.clientY
  onDrop = options.onDrop
  window.addEventListener('pointermove', handleMove, { passive: false })
  window.addEventListener('pointerup', handleUp)
  window.addEventListener('pointercancel', handleCancel)
  window.addEventListener('keydown', handleKey)
}

export function cancelBoardDrag(): void {
  if (boardDrag.active) handleCancel()
}
