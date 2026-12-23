import { reactive, watch } from 'vue'
import { playTone } from './soundPresets'

/** 倒计时 / 秒表的跨页面持久化状态：
 *  用绝对时间戳（endAt / startedAt）记账，所以关闭页面、刷新、切后台后
 *  重新打开时进度仍然是正确的（浏览器没有真正的后台进程，只能这样记账）。 */
export const TIME_TOOLS_KEY = 'sf.timetools.v1'
/** 旧版本内置的默认 5 分钟时长，仅用于升级时清理未使用过的默认倒计时 */
const LEGACY_DEFAULT_TIMER_MS = 5 * 60 * 1000

export interface TimerState {
  running: boolean
  /** 是否已开始过（暂停状态也算，用于展示 remaining 而不是输入值） */
  armed: boolean
  endAt: number | null
  remainingMs: number
  durationMs: number
  finishedAt: number | null
}

/** 倒计时页面里可以同时存在多个计时器，每个带一个固定 id */
export interface TimerEntry extends TimerState {
  id: string
}

export interface StopwatchState {
  running: boolean
  startedAt: number | null
  elapsedMs: number
  /** 每次计次时的累计毫秒数，按时间先后排列 */
  laps: number[]
}

function blankTimer(durationMs = 0): TimerState {
  return {
    running: false,
    armed: false,
    endAt: null,
    remainingMs: durationMs,
    durationMs,
    finishedAt: null,
  }
}

let timerSeq = 0
function newTimerId(): string {
  timerSeq += 1
  return 't' + Date.now().toString(36) + '-' + timerSeq
}

export const timeTools = reactive({
  /** 全局心跳，驱动所有时间显示 */
  now: Date.now(),
  /** 主计时器：看板上的计时器卡片、角标显示的都是它 */
  timer: blankTimer() as TimerState,
  /** 计时器页面里额外创建的计时器（与主计时器同时各自计时） */
  extraTimers: [] as TimerEntry[],
  stopwatch: { running: false, startedAt: null, elapsedMs: 0, laps: [] } as StopwatchState,
})

/** 任意一个计时器的剩余毫秒数 */
export function timerRemainingOf(timer: TimerState): number {
  if (timer.running && timer.endAt !== null) return Math.max(0, timer.endAt - timeTools.now)
  return Math.max(0, timer.remainingMs)
}

export function stopwatchElapsedMs(): number {
  const stopwatch = timeTools.stopwatch
  if (stopwatch.running && stopwatch.startedAt !== null) {
    return Math.max(0, stopwatch.elapsedMs + (timeTools.now - stopwatch.startedAt))
  }
  return Math.max(0, stopwatch.elapsedMs)
}

/** 开始任意一个计时器；传入 durationMs 时先按新时长上膛 */
export function startTimerOf(timer: TimerState, durationMs?: number): void {
  if (timer.running) return
  if (typeof durationMs === 'number') {
    const ms = Math.max(0, Math.round(durationMs))
    timer.durationMs = ms
    timer.remainingMs = ms
    timer.armed = true
  }
  if (!timer.armed || timer.remainingMs <= 0) return
  timer.finishedAt = null
  timer.running = true
  timer.endAt = Date.now() + timer.remainingMs
  timeTools.now = Date.now()
}

export function pauseTimerOf(timer: TimerState): void {
  if (!timer.running) return
  timer.remainingMs = timerRemainingOf(timer)
  timer.running = false
  timer.endAt = null
  timeTools.now = Date.now()
}

export function resetTimerOf(timer: TimerState, durationMs = 0): void {
  const ms = Math.max(0, Math.round(durationMs))
  timer.running = false
  timer.armed = false
  timer.endAt = null
  timer.durationMs = ms
  timer.remainingMs = ms
  timer.finishedAt = null
  timeTools.now = Date.now()
}

/** 在计时器页面新建一个独立计时器并立刻开始 */
export function createTimer(durationMs: number): TimerEntry {
  const ms = Math.max(1000, Math.round(durationMs))
  const entry: TimerEntry = { id: newTimerId(), ...blankTimer(ms), armed: true }
  entry.running = true
  entry.endAt = Date.now() + ms
  timeTools.extraTimers.push(entry)
  timeTools.now = Date.now()
  return entry
}

/** 删除一个计时器。删除主计时器 id='primary' 时：有额外计时器则把最早一条顶上来，
 *  没有则清空主计时器，从而真正删掉用户添加的最后一个倒计时。 */
export function removeTimer(id: string): void {
  if (id === 'primary') {
    const next = timeTools.extraTimers.shift()
    if (next) {
      const { id: _id, ...state } = next
      Object.assign(timeTools.timer, state)
    } else {
      resetTimerOf(timeTools.timer, 0)
    }
    timeTools.now = Date.now()
    return
  }
  const at = timeTools.extraTimers.findIndex((entry) => entry.id === id)
  if (at >= 0) timeTools.extraTimers.splice(at, 1)
}

// ---------- 主计时器的兼容入口（看板卡片、编辑模式等仍用这几个） ----------
export function timerRemainingMs(): number {
  return timerRemainingOf(timeTools.timer)
}

export function startTimer(durationMs?: number): void {
  startTimerOf(timeTools.timer, durationMs)
}

export function pauseTimer(): void {
  pauseTimerOf(timeTools.timer)
}

export function resetTimer(durationMs = 0): void {
  resetTimerOf(timeTools.timer, durationMs)
}

export function startStopwatch(): void {
  const stopwatch = timeTools.stopwatch
  if (stopwatch.running) return
  stopwatch.running = true
  stopwatch.startedAt = Date.now()
  timeTools.now = Date.now()
}

export function pauseStopwatch(): void {
  const stopwatch = timeTools.stopwatch
  if (!stopwatch.running) return
  stopwatch.elapsedMs = stopwatchElapsedMs()
  stopwatch.running = false
  stopwatch.startedAt = null
  timeTools.now = Date.now()
}

export function resetStopwatch(): void {
  const stopwatch = timeTools.stopwatch
  stopwatch.running = false
  stopwatch.startedAt = null
  stopwatch.elapsedMs = 0
  stopwatch.laps = []
  timeTools.now = Date.now()
}

/** 记录一次计次（累计时间），重复点击同一时刻不会重复入列 */
export function lapStopwatch(): void {
  const stopwatch = timeTools.stopwatch
  const elapsed = stopwatchElapsedMs()
  if (elapsed <= 0) return
  const last = stopwatch.laps[stopwatch.laps.length - 1]
  if (last !== undefined && elapsed - last < 50) return
  stopwatch.laps.push(elapsed)
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** mm:ss 或 h:mm:ss */
export function formatClock(ms: number, withCentis = false): string {
  const total = Math.max(0, Math.floor(ms))
  const hours = Math.floor(total / 3600000)
  const minutes = Math.floor((total % 3600000) / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const centis = Math.floor((total % 1000) / 10)
  const base = hours > 0 ? hours + ':' + pad(minutes) + ':' + pad(seconds) : pad(minutes) + ':' + pad(seconds)
  return withCentis ? base + '.' + pad(centis) : base
}

/** 卡片角标用的紧凑格式：不足 1 小时 mm:ss，否则 h:mm */
export function formatBadge(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  if (hours > 0) return hours + ':' + pad(Math.floor((total % 3600) / 60))
  return pad(Math.floor(total / 60)) + ':' + pad(total % 60)
}

// ---------- 持久化 ----------
interface StoredShape {
  v: number
  timer: TimerState
  stopwatch: StopwatchState
  extraTimers?: TimerState[]
}

function save(): void {
  try {
    const payload: StoredShape = {
      v: 3,
      timer: { ...timeTools.timer },
      stopwatch: { ...timeTools.stopwatch },
      extraTimers: timeTools.extraTimers.map((entry) => {
        const { id: _id, ...rest } = entry
        return { ...rest }
      }),
    }
    localStorage.setItem(TIME_TOOLS_KEY, JSON.stringify(payload))
  } catch {
    // 隐私模式写入失败时忽略
  }
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function applyStoredTimer(target: TimerState, stored: Partial<TimerState>): void {
  target.running = Boolean(stored.running)
  target.armed = Boolean(stored.armed)
  target.endAt = typeof stored.endAt === 'number' ? stored.endAt : null
  target.durationMs = num(stored.durationMs, 0)
  target.remainingMs = num(stored.remainingMs, target.durationMs)
  target.finishedAt = typeof stored.finishedAt === 'number' ? stored.finishedAt : null
}

function load(): void {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(TIME_TOOLS_KEY)
  } catch {
    return
  }
  if (!raw) return
  try {
    const parsed = JSON.parse(raw) as Partial<StoredShape>
    if (parsed.timer) {
      // v3：取消默认 5 分钟。旧数据若仍是完全未使用过的 5 分钟默认状态则一并清空；
      // 真正开始/暂停/完成过的计时器保持原样，避免误删用户的倒计时。
      const legacyDefault =
        num(parsed.v, 2) < 3 &&
        parsed.timer.durationMs === LEGACY_DEFAULT_TIMER_MS &&
        parsed.timer.remainingMs === LEGACY_DEFAULT_TIMER_MS &&
        !parsed.timer.running &&
        !parsed.timer.armed &&
        (parsed.timer.finishedAt === null || parsed.timer.finishedAt === undefined)
      if (!legacyDefault) applyStoredTimer(timeTools.timer, parsed.timer)
    }
    if (Array.isArray(parsed.extraTimers)) {
      for (const stored of parsed.extraTimers) {
        if (!stored || typeof stored !== 'object') continue
        const entry: TimerEntry = { id: newTimerId(), ...blankTimer() }
        applyStoredTimer(entry, stored)
        timeTools.extraTimers.push(entry)
      }
    }
    const stopwatch = parsed.stopwatch
    if (stopwatch) {
      timeTools.stopwatch.running = Boolean(stopwatch.running)
      timeTools.stopwatch.startedAt = typeof stopwatch.startedAt === 'number' ? stopwatch.startedAt : null
      timeTools.stopwatch.elapsedMs = num(stopwatch.elapsedMs, 0)
      timeTools.stopwatch.laps = Array.isArray(stopwatch.laps)
        ? stopwatch.laps.filter((lap: unknown) => typeof lap === 'number' && Number.isFinite(lap) && lap >= 0)
        : []
    }
  } catch {
    // 数据损坏时按默认值继续
  }
}

/** 计时到点：停止并提示 */
function finishTimer(timer: TimerState): void {
  timer.finishedAt = timer.endAt ?? Date.now()
  timer.running = false
  timer.armed = true
  timer.remainingMs = 0
  timer.endAt = null
  try {
    playTone('ding', 0.8, true)
  } catch {
    // 浏览器可能拦截自动播放
  }
  save()
}

/** 所有计时器（主 + 额外），到点后各自收尾 */
function allTimers(): TimerState[] {
  return [timeTools.timer, ...timeTools.extraTimers]
}

function tick(): void {
  const now = Date.now()
  timeTools.now = now
  for (const timer of allTimers()) {
    if (timer.running && timer.endAt !== null && timer.endAt <= now) finishTimer(timer)
  }
}

load()
// 页面关闭期间到点的倒计时，恢复后立刻判定
for (const timer of allTimers()) {
  if (timer.running && timer.endAt !== null && timer.endAt <= Date.now()) finishTimer(timer)
}
timeTools.now = Date.now()

watch(
  () => [timeTools.timer, timeTools.stopwatch, timeTools.extraTimers],
  () => save(),
  { deep: true },
)

if (typeof window !== 'undefined') {
  window.setInterval(tick, 200)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick()
    else save()
  })
  window.addEventListener('pagehide', save)
}
