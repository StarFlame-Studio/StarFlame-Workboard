<!--
  手写板卡片：手指 / 触控笔直接在卡片里写字。

  数据是可同步的笔画文档（存本机 IndexedDB），坐标归一化 0~1，换尺寸/换设备按比例还原。
  实时绘制用 Canvas 2D（增量画线段）；SVG 只在导出时由笔画现算。
  画布透明叠在卡片上，玻璃仍由外层的 LiquidGlass 提供，互不干扰。
-->
<template>
  <div ref="wrapRef" class="whiteboard" :class="'whiteboard--' + tool">
    <canvas
      ref="canvasRef"
      class="whiteboard-canvas"
      :class="{ 'is-idle': !ready || !started || disabled }"
      @pointercancel="onPointerUp"
      @pointerdown="onPointerDown"
      @lostpointercapture="onLostCapture"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
    />
    <div v-if="readOnly" class="whiteboard-readonly">当前为只读模式</div>
    <div v-if="ready && !disabled && !readOnly && showSyncBadge" class="whiteboard-sync" :class="'is-' + syncState" :title="syncTitle">
      <span class="wb-sync-dot" />{{ syncLabel }}<span v-if="syncDetail" class="wb-sync-detail">{{ syncDetail }}</span>
    </div>

    <div v-if="ready && !started && !disabled" class="whiteboard-start">
      <button class="wb-start-btn" type="button" @click="started = true">
        <v-icon icon="mdi-pencil" size="16" />
        <span>开始书写</span>
      </button>
    </div>

    <div
      v-if="ready && !disabled"
      ref="toolsRef"
      class="whiteboard-tools"
      :class="{ 'is-active': toolsActive, 'is-menu-open': menuOpen }"
      @pointerenter="onToolsEnter"
      @pointerleave="onToolsLeave"
      @pointerdown.stop="onToolsDown"
      @pointerup.stop="onToolsUp"
      @pointercancel="onToolsUp"
    >
      <button class="wb-btn" :class="{ 'is-on': tool === 'pen' }" title="画笔" type="button" @click="tool = 'pen'">
        <v-icon icon="mdi-pencil" size="16" />
      </button>
      <button class="wb-btn" :class="{ 'is-on': tool === 'eraser' }" title="橡皮（整笔擦除）" type="button" @click="tool = 'eraser'">
        <v-icon icon="mdi-eraser" size="16" />
      </button>
      <span class="wb-sep" />
      <button
        v-for="c in palette"
        :key="c.value"
        class="wb-dot"
        :class="{ 'is-on': color === c.value }"
        :style="{ background: c.preview }"
        :title="c.label"
        type="button"
        @click="pickColor(c.value)"
      />
      <span class="wb-sep" />
      <button class="wb-btn" :title="widthRatio === THIN ? '细笔' : '粗笔'" type="button" @click="toggleWidth">
        <span class="wb-width" :style="{ width: widthPxPreview + 'px', height: widthPxPreview + 'px' }" />
      </button>
      <span class="wb-sep" />
      <button class="wb-btn" :disabled="!canUndo" title="撤销" type="button" @click="undo">
        <v-icon icon="mdi-restore" size="16" />
      </button>
      <button class="wb-btn" :disabled="strokeCount === 0" title="清空" type="button" @click="clearAll">
        <v-icon icon="mdi-delete-outline" size="16" />
      </button>
      <button class="wb-btn wb-menu-toggle" :class="{ 'is-on': menuOpen }" title="导出 / 导入" type="button" @click="toggleMenu">
        <v-icon icon="mdi-download" size="16" />
      </button>
      <div v-if="menuOpen" class="wb-menu" @pointerdown.stop>
        <button class="wb-menu-item" type="button" :disabled="strokeCount === 0" @click="onMenuPng">
          <v-icon icon="mdi-image-outline" size="14" /><span>导出 PNG</span>
        </button>
        <button class="wb-menu-item" type="button" :disabled="strokeCount === 0" @click="onMenuSvg">
          <v-icon icon="mdi-shape-outline" size="14" /><span>导出 SVG</span>
        </button>
        <button class="wb-menu-item" type="button" :disabled="strokeCount === 0" @click="onMenuJson">
          <v-icon icon="mdi-code-json" size="14" /><span>导出 JSON</span>
        </button>
        <button class="wb-menu-item" type="button" @click="onMenuImport">
          <v-icon icon="mdi-file-import-outline" size="14" /><span>导入 JSON</span>
        </button>
        <div v-if="importError" class="wb-menu-error">{{ importError }}</div>
      </div>
    </div>

    <div v-if="ready && (!disabled || readOnly) && !conflict" class="wb-pager" @pointerdown.stop @pointerup.stop>
      <button class="wb-pager-btn" :disabled="page <= 1" title="上一页" type="button" @click="goPage(page - 1)">
        <v-icon icon="mdi-chevron-left" size="14" />
      </button>
      <span class="wb-pager-num">{{ page }}/{{ PAGE_MAX }}</span>
      <button class="wb-pager-btn" :disabled="page >= PAGE_MAX" title="下一页" type="button" @click="goPage(page + 1)">
        <v-icon icon="mdi-chevron-right" size="14" />
      </button>
    </div>

    <input ref="importInputRef" class="wb-file-input" type="file" accept=".json,application/json" @change="onImportFile" />

    <div v-if="saveFailed" class="whiteboard-warn">保存失败：本机存储空间不足</div>

    <div v-if="conflict" class="whiteboard-conflict" @pointerdown.stop @pointerup.stop>
      <div class="wb-conflict-card">
        <div class="wb-conflict-title">手写板同步冲突</div>
        <div class="wb-conflict-desc">{{ conflictText }}</div>
        <div class="wb-conflict-actions">
          <button v-if="conflict.canMerge" class="wb-conflict-btn is-primary" type="button" @click="resolveConflict('merge')">
            合并
          </button>
          <button class="wb-conflict-btn" :class="{ 'is-primary': !conflict.canMerge }" type="button" @click="resolveConflict('cloud')">
            使用云端
          </button>
          <button class="wb-conflict-btn" type="button" @click="resolveConflict('local')">保留本机</button>
        </div>
        <div v-if="conflict.canMerge" class="wb-conflict-tip">“保留本机”会覆盖云端，“使用云端”会丢弃本机未上传的笔画。</div>
        <div v-else class="wb-conflict-tip">两边内容属于不同批次，无法自动合并；“保留本机”会覆盖云端。</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  MAX_POINTS_PER_STROKE,
  emptyDoc,
  loadHistory,
  loadWhiteboard,
  newStrokeId,
  sanitizeDoc,
  saveHistory,
  saveWhiteboard,
  trimDoc,
  trimHistory,
  validateWhiteboardDoc,
  whiteboardStorageKey,
  type Stroke,
  type StrokePoint,
  type WhiteboardAction,
  type WhiteboardDoc,
} from '@/lib/whiteboardStore'
import { strokesToSvg } from '@/lib/whiteboardSvg'
import { cardThemeMode } from '@/lib/cardTheme'
import { liquidGlassConfig } from '@/lib/liquidGlassSettings'
import { useBoardStore } from '@/stores/board'
import { useSessionStore } from '@/stores/session'
import { LOCAL_CLASS_ID } from '@/lib/dataSource'
import { isManualLocalPreferred } from '@/lib/dataModePreference'
import { deviceMode } from '@/lib/deviceMode'
import { onBoardChange, onRealtimeStatus, isRealtimeConnected } from '@/lib/realtime'
import { ApiError, isServerConnectionError } from '@/lib/api'
import {
  fetchWhiteboard,
  hasWhiteboardContent,
  mergeWhiteboardDocs,
  sameWhiteboardDoc,
  saveWhiteboardRemote,
  snapshotCloudDoc,
  type WhiteboardRemoteState,
} from '@/lib/whiteboardSync'

const props = withDefaults(defineProps<{ cardKey: string; disabled?: boolean; readOnly?: boolean }>(), {
  disabled: false,
  readOnly: false,
})

type SyncState = 'idle' | 'syncing' | 'synced' | 'retrying' | 'error' | 'conflict' | 'readonly' | 'local'

interface ConflictState {
  remoteDoc: WhiteboardDoc
  remoteRevision: number
  canMerge: boolean
  localGeneration: number
  remoteGeneration: number
}

const board = useBoardStore()
const session = useSessionStore()
const classId = computed(() => board.data?.class?.id ?? null)
const storageKey = computed(() => whiteboardStorageKey(props.cardKey, classId.value))
/** 当前页（1~5）的页码记忆，按「班级 + 卡片」存本机 */
const pagePrefKey = computed(() => 'sf.whiteboard.page.' + (classId.value ?? 'local') + ':' + props.cardKey)
function pageStorageKey(target: number): string {
  return target <= 1 ? storageKey.value : storageKey.value + '-p' + target
}
/** 云端 key：第 1 页沿用原 key，第 2~5 页用 <cardKey>-p<N>（符合同步接口的 key 规则） */
function pageCloudKey(target: number): string {
  return target <= 1 ? props.cardKey : props.cardKey + '-p' + target
}
function readSavedPage(): number {
  try {
    const raw = Number(localStorage.getItem(pagePrefKey.value))
    return Number.isInteger(raw) && raw >= 1 && raw <= PAGE_MAX ? raw : 1
  } catch {
    return 1
  }
}
function writeSavedPage(target: number): void {
  try {
    localStorage.setItem(pagePrefKey.value, String(target))
  } catch {
    // 隐私模式忽略
  }
}
const cloudEligible = computed(
  () => Boolean(classId.value) && classId.value !== LOCAL_CLASS_ID && !isManualLocalPreferred(),
)
const syncState = ref<SyncState>('idle')
const conflict = ref<ConflictState | null>(null)
/** 最近一次同步失败的错误信息（角标上直接显示） */
const syncError = ref('')
/** 已连续重试次数（最多 RETRY_MAX 次） */
const retryCount = ref(0)
const RETRY_MAX = 5
/** 同步完成后 3 秒隐藏角标 */
let syncedTimer: number | undefined

const syncLabel = computed(() => {
  switch (syncState.value) {
    case 'syncing':
      return '同步中'
    case 'synced':
      return '同步完成'
    case 'retrying':
      return '正在重试（' + Math.max(1, Math.min(RETRY_MAX, retryCount.value)) + '/' + RETRY_MAX + '）'
    case 'error':
      return '同步失败'
    case 'conflict':
      return '有冲突待处理'
    default:
      return ''
  }
})
const syncDetail = computed(() => {
  if (syncState.value !== 'retrying' && syncState.value !== 'error') return ''
  return syncError.value
})
const showSyncBadge = computed(() => cloudEligible.value && syncLabel.value !== '')
const syncTitle = computed(() => {
  if (syncState.value === 'conflict') return '云端和本机都有新内容，点击卡片上的提示处理'
  const detail = syncDetail.value
  return syncLabel.value + (detail ? '：' + detail : '')
})
const conflictText = computed(() => {
  const current = conflict.value
  if (!current) return ''
  if (current.canMerge) return '云端和本机都有新的笔画，可以合并，或只保留其中一方。'
  if (current.localGeneration < current.remoteGeneration) {
    return '云端内容已清空并重新书写，本机还是旧内容。建议使用云端。'
  }
  if (current.localGeneration > current.remoteGeneration) {
    return '本机已清空并重新书写，云端还是旧内容。保留本机会覆盖云端。'
  }
  return '云端和本机内容不一致，请选择要保留的一方。'
})

/**
 * 只有手机 / 平板（deviceMode phone / tablet）在载入/刷新后先锁画布、显示「开始书写」
 * （即使有笔记也显示，避免误触写画）。
 * 一体机（terminal）和桌面（desktop）保持「有笔记就直接可写、不显示按钮」。
 */
function lockCanvasOnLoad(): boolean {
  if (typeof window === 'undefined') return false
  const mode = deviceMode.value
  if (mode !== 'phone' && mode !== 'tablet') return false
  // 非触屏的窄桌面窗口也会被判成 phone：没有触摸就不锁，保持桌面行为
  const points = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0
  return (
    points > 0 ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
    Boolean(window.matchMedia?.('(hover: none)').matches)
  )
}

/** 线宽按卡片短边比例存，缩放后观感一致 */
const THIN = 0.004
const THICK = 0.009
/** 橡皮半径同样是比例 */
const ERASER = 0.035

const wrapRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const tool = ref<'pen' | 'eraser'>('pen')
const color = ref(themeInk())
const widthRatio = ref(THIN)
const strokeCount = ref(0)
/** 是否已点「开始书写」：不持久化，刷新后重新出现，避免误触 */
const started = ref(false)
/** 数据是否已从 IndexedDB 读完：读完前不开放交互，避免新笔画被初始化的读结果覆盖 */
const ready = ref(false)
const canUndo = ref(false)
/** 写入失败（IndexedDB 配额等）时提示，不能假装保存成功 */
const saveFailed = ref(false)
/** 工具栏：指针不在上面时半透明（0.7），在上面或菜单展开时 100% */
const toolsActive = ref(false)
const menuOpen = ref(false)
const importError = ref('')
const toolsRef = ref<HTMLElement | null>(null)
const importInputRef = ref<HTMLInputElement | null>(null)
/** 每个班最多 5 页 */
const PAGE_MAX = 5
const page = ref(1)
/** 有笔画后自动算已开始书写，避免「开始书写」和笔记同时出现 */
watch(strokeCount, (count) => {
  // 空文档 → 重新显示「开始书写」；非触屏有笔画 → 直接算已开始。
  // 触屏（安卓等）有笔画时不改 started：刷新/翻页后保持锁定，等用户点「开始书写」。
  if (count === 0) started.value = false
  else if (!lockCanvasOnLoad()) started.value = true
})

const palette = [
  { value: '#ffffff', label: '白色', preview: '#ffffff' },
  { value: '#111827', label: '黑色', preview: '#111827' },
  { value: '#dc2626', label: '红色', preview: '#dc2626' },
  { value: '#2563eb', label: '蓝色', preview: '#2563eb' },
]

/** 板面是否为深色底：黑 / 深绿 / 深蓝 恒为深色；跟随主题时看当前主题 */
function boardIsDark(): boolean {
  const tone = liquidGlassConfig.value.whiteboardBg
  // 注意：这里不能读 isLiquid（它比 themeInk 晚声明，setup 初始化时会 TDZ 报错）
  if (cardThemeMode.value === 'liquid' && (tone === 'black' || tone === 'green' || tone === 'blue')) return true
  return typeof document !== 'undefined' && document.documentElement.classList.contains('v-theme--dark')
}

function themeInk(): string {
  return boardIsDark() ? '#ffffff' : '#111827'
}

/** 用户手动选过颜色后，换板面底色不再改墨色 */
let colorPicked = false
function pickColor(value: string): void {
  colorPicked = true
  color.value = value
}

// 换了板面底色（黑 / 深绿 / 深蓝 / 跟随主题）时，没手动选过颜色就跟着换墨色，保证对比度
watch(
  () => [liquidGlassConfig.value.whiteboardBg, cardThemeMode.value],
  () => {
    if (!colorPicked) color.value = themeInk()
  },
)

/**
 * 文档模型（见 lib/whiteboardStore.ts）：
 * - 每笔带稳定 id，删除写墓碑（deleted），清空递增 generation
 * - revision 每次保存 +1，为后续云端同步（乐观锁 / 合并）留好字段
 */
let doc: WhiteboardDoc = emptyDoc()
/** 撤销栈：与文档一起本机保存，刷新后仍能撤销 */
let actions: WhiteboardAction[] = []
let drawing: Stroke | null = null
let erasing = false
/** 当前这次手势的 pointerId：多指时只认第一根手指 */
let activePointerId: number | null = null
let erased: Array<{ index: number; stroke: Stroke }> = []
let dirty = false
let ro: ResizeObserver | null = null
const ctx = shallowRef<CanvasRenderingContext2D | null>(null)

let activeKey = ''
/** 当前页对应的云端 key（第 1 页 = cardKey，第 2~5 页 = cardKey-pN） */
let activeCloudKey = ''
/** 当前页所属班级（切班时用来给旧页补传） */
let activeClassId = ''
/** 已经放下（翻页 / 切班）但还有未上传改动的页面：后台补传，不依赖当前页的定时器 */
const inactivePending = new Map<string, { cloudKey: string; classId: string }>()
let alive = false
let syncing = false
let pushTimer: number | undefined
let retryTimer: number | undefined
let retryDelay = 1500
let pendingAfterSync = false
let deferredSync = false
let pollTimer: number | undefined
let stopRealtime: (() => void) | null = null
let stopRealtimeStatus: (() => void) | null = null

const widthPxPreview = computed(() => (widthRatio.value === THIN ? 4 : 7))

function cssColor(): string {
  return color.value || themeInk()
}

function stretch(): number {
  const el = wrapRef.value
  if (!el) return 1
  return Math.min(el.clientWidth, el.clientHeight) || 1
}

function toPx(point: StrokePoint): { x: number; y: number } {
  const el = wrapRef.value
  const w = el?.clientWidth ?? 1
  const h = el?.clientHeight ?? 1
  return { x: point.x * w, y: point.y * h }
}

function resizeCanvas(): void {
  const el = wrapRef.value
  const canvas = canvasRef.value
  if (!el || !canvas) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.max(1, Math.round(el.clientWidth * dpr))
  const h = Math.max(1, Math.round(el.clientHeight * dpr))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  ctx.value = canvas.getContext('2d')
  ctx.value?.setTransform(dpr, 0, 0, dpr, 0, 0)
  redraw()
}

function paintStroke(target: CanvasRenderingContext2D, stroke: Stroke): void {
  const pts = stroke.points
  if (!pts.length) return
  const base = stretch()
  const lineWidth = Math.max(0.6, stroke.width * base)
  target.strokeStyle = stroke.color
  target.fillStyle = stroke.color
  target.lineWidth = lineWidth
  target.lineCap = 'round'
  target.lineJoin = 'round'
  if (pts.length === 1) {
    const p = toPx(pts[0]!)
    target.beginPath()
    target.arc(p.x, p.y, lineWidth / 2, 0, Math.PI * 2)
    target.fill()
    return
  }
  target.beginPath()
  let prev = toPx(pts[0]!)
  target.moveTo(prev.x, prev.y)
  for (let i = 1; i < pts.length; i++) {
    const cur = toPx(pts[i]!)
    const mid = { x: (prev.x + cur.x) / 2, y: (prev.y + cur.y) / 2 }
    target.quadraticCurveTo(prev.x, prev.y, mid.x, mid.y)
    prev = cur
  }
  target.lineTo(prev.x, prev.y)
  target.stroke()
}

function redraw(): void {
  const canvas = canvasRef.value
  const context = ctx.value
  if (!canvas || !context) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  context.save()
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.restore()
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  for (const stroke of doc.strokes) paintStroke(context, stroke)
}

function eventPoint(event: PointerEvent): StrokePoint {
  const el = wrapRef.value
  const rect = el?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 }
  // 夹到 0~1：指针捕获后可能拖出画布，越界点会让缩放/导出错位
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width))),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / Math.max(1, rect.height))),
    p: event.pressure > 0 ? event.pressure : undefined,
  }
}

function drawSegment(stroke: Stroke): void {
  const context = ctx.value
  if (!context) return
  const pts = stroke.points
  if (pts.length < 2) {
    paintStroke(context, { ...stroke, points: [pts[0]!] })
    return
  }
  const a = toPx(pts[pts.length - 2]!)
  const b = toPx(pts[pts.length - 1]!)
  context.strokeStyle = stroke.color
  context.lineWidth = Math.max(0.6, stroke.width * stretch())
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.beginPath()
  context.moveTo(a.x, a.y)
  context.lineTo(b.x, b.y)
  context.stroke()
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const lengthSq = dx * dx + dy * dy
  if (!lengthSq) return Math.hypot(px - ax, py - ay)
  let t = ((px - ax) * dx + (py - ay) * dy) / lengthSq
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function eraseAt(point: StrokePoint): void {
  const el = wrapRef.value
  if (!el) return
  const px = point.x * el.clientWidth
  const py = point.y * el.clientHeight
  const radius = ERASER * stretch()
  let removed = false
  for (let i = doc.strokes.length - 1; i >= 0; i--) {
    const stroke = doc.strokes[i]!
    const hitRadius = radius + (stroke.width * stretch()) / 2
    const pts = stroke.points
    let hit = false
    if (pts.length === 1) {
      const p = toPx(pts[0]!)
      hit = Math.hypot(px - p.x, py - p.y) <= hitRadius
    } else {
      for (let j = 1; j < pts.length && !hit; j++) {
        const a = toPx(pts[j - 1]!)
        const b = toPx(pts[j]!)
        hit = distanceToSegment(px, py, a.x, a.y, b.x, b.y) <= hitRadius
      }
    }
    if (hit) {
      erased.unshift({ index: i, stroke })
      doc.strokes.splice(i, 1)
      if (!doc.deleted.includes(stroke.id)) doc.deleted.push(stroke.id)
      removed = true
    }
  }
  if (removed) {
    dirty = true
    redraw()
    strokeCount.value = doc.strokes.length
  }
}

function persistHistory(): void {
  actions = trimHistory(actions)
  canUndo.value = actions.length > 0
  void saveHistory(activeKey, actions)
}

/** 写盘：revision +1，记录更新时间；失败时提示用户，并保留 dirty 以便下次重试 */
/** 写盘；返回是否保存成功（翻页前必须检查：失败了不能把旧页换掉） */
async function persist(): Promise<boolean> {
  if (!dirty) return true
  dirty = false
  doc = { ...doc, revision: doc.revision + 1, updatedAt: Date.now(), pendingSync: true }
  // 上次同步失败后用户又改了：清掉失败状态，重新开始一轮重试（否则 retryCount 已到 5，后续不再重试）
  if (cloudEligible.value && syncState.value === 'error') {
    retryCount.value = 0
    syncError.value = ''
    syncState.value = 'idle'
  }
  // 写完就显示「同步中」，直到推送成功（或失败进入重试）
  beginSyncActivity()
  const ok = await saveWhiteboard(activeKey, doc)
  saveFailed.value = !ok
  if (!ok) dirty = true
  return ok
}

async function saveLocalDoc(key: string): Promise<void> {
  const ok = await saveWhiteboard(key, doc)
  saveFailed.value = !ok
}

async function backupLocalDoc(key: string): Promise<void> {
  try {
    await saveWhiteboard(key + ':backup', { ...doc, pendingSync: false })
  } catch {
    // 备份失败不阻塞用户处理冲突
  }
}

async function backupRemoteDoc(key: string, remote: WhiteboardDoc, revision: number): Promise<void> {
  try {
    await saveWhiteboard(key + ':cloud-backup', { ...sanitizeDoc(remote), baseRevision: revision, pendingSync: false })
  } catch {
    // 备份失败不阻塞用户处理冲突
  }
}

/**
 * 进入「同步中」。重试 / 失败 / 冲突 / 只读状态下不覆盖：
 * 否则每次自动重试都会把「正在重试（n/5）· 原因」盖成「同步中」，看不到失败原因。
 */
function beginSyncActivity(): void {
  if (!cloudEligible.value) return
  if (
    syncState.value === 'conflict' ||
    syncState.value === 'readonly' ||
    syncState.value === 'retrying' ||
    syncState.value === 'error'
  ) {
    return
  }
  if (syncedTimer !== undefined) {
    window.clearTimeout(syncedTimer)
    syncedTimer = undefined
  }
  syncState.value = 'syncing'
}

function markSynced(): void {
  syncState.value = 'synced'
  syncError.value = ''
  retryCount.value = 0
  retryDelay = 1500
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
  // 「同步完成」只显示 3 秒，随后清空
  if (syncedTimer !== undefined) window.clearTimeout(syncedTimer)
  syncedTimer = window.setTimeout(() => {
    syncedTimer = undefined
    if (syncState.value === 'synced') syncState.value = 'idle'
  }, 3000)
}

function openConflict(remote: WhiteboardDoc, revision: number): void {
  const remoteDoc = sanitizeDoc(remote)
  conflict.value = {
    remoteDoc,
    remoteRevision: revision,
    canMerge: doc.generation === remoteDoc.generation,
    localGeneration: doc.generation,
    remoteGeneration: remoteDoc.generation,
  }
  syncState.value = 'conflict'
}

async function applyRemoteDoc(remote: WhiteboardDoc, revision: number, key: string): Promise<void> {
  doc = { ...sanitizeDoc(remote), baseRevision: revision, pendingSync: false }
  dirty = false
  actions = []
  canUndo.value = false
  strokeCount.value = doc.strokes.length
  await saveHistory(key, [])
  await saveLocalDoc(key)
  redraw()
}

/**
 * 应用合并后的文档。合并保留本机撤销栈（keepHistory=true）：
 * 同步不应该让「撤销」按钮变灰，用户刚写的笔画仍应能撤回。
 * 只有云端覆盖 / 换文档这类整体替换才清空历史。
 */
async function applyLocalDoc(next: WhiteboardDoc, key: string, keepHistory = false): Promise<void> {
  doc = next
  dirty = false
  if (!keepHistory) {
    actions = []
    canUndo.value = false
    await saveHistory(key, [])
  } else {
    // 合并后不能保留「清空」撤销记录：它存的是整份旧文档快照，撤销会把合并进来的远端笔画一起抹掉
    actions = actions.filter((action) => action.type !== 'clear')
    actions = trimHistory(actions)
    persistHistory()
  }
  strokeCount.value = next.strokes.length
  await saveLocalDoc(key)
  redraw()
}

function scheduleSync(delay = 1200): void {
  if (!alive || !ready.value || conflict.value) return
  if (pushTimer !== undefined) window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(() => {
    pushTimer = undefined
    void syncNow()
  }, delay)
}

function scheduleRetry(): void {
  if (!alive || retryTimer !== undefined) return
  const delay = retryDelay
  retryDelay = Math.min(retryDelay * 2, 60000)
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined
    void syncNow()
  }, delay)
}

function isDrawingNow(): boolean {
  return activePointerId !== null || drawing !== null || erasing
}

/** 把同步失败翻译成用户能看懂的原因（区分离线 / 超时 / 服务端状态码） */
function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const nav = typeof navigator !== 'undefined' ? navigator : null
    const connType = (nav as (Navigator & { connection?: { type?: string } }) | null)?.connection?.type
    const offline = nav ? nav.onLine === false || connType === 'none' : false
    // 浏览器明确离线时，不管收到什么状态码（开发代理断网会回 500）都按断网提示
    if (offline) return '网络未连接，联网后自动重试'
    if (error.status === 0) {
      const code = error.causeCode
      if (code === 'ERR_NETWORK' || code === 'ERR_INTERNET_DISCONNECTED') {
        return '网络未连接，联网后自动重试'
      }
      if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') return '请求超时，服务器没有响应'
      if (code === 'ERR_CANCELED') return '请求已取消，稍后重试'
      return '连不上服务器，请检查网络'
    }
    if (error.status === 401) return '登录已失效，需要重新登录'
    if (error.status === 403) return '当前设备为只读，不能同步'
    if (error.status === 404) return '同步接口不存在（服务端版本太旧？）'
    if (error.status === 429) return '请求太频繁，稍后自动重试'
    if (error.status >= 500) {
      if (error.message && error.message !== '请求失败，请稍后重试') return error.message
      // 500 且没有服务端 JSON 文案：多半是本地开发代理 / 网关连不上上游
      if (error.status === 500) return '连不上服务器，请检查网络'
      return '服务器出错（' + error.status + '）'
    }
    if (error.message) return error.message
    return '请求失败（' + error.status + '）'
  }
  if (error instanceof Error && error.message) return error.message
  return '未知错误'
}

function handleSyncError(error: unknown): void {
  syncError.value = errorMessage(error)
  if (error instanceof ApiError && error.status === 403) {
    syncState.value = 'readonly'
    retryCount.value = 0
    return
  }
  const connection = isServerConnectionError(error) || (error instanceof ApiError && error.status === 0)
  const retriable = connection || !(error instanceof ApiError) || error.status === 429 || error.status >= 500
  if (!retriable || retryCount.value >= RETRY_MAX) {
    syncState.value = 'error'
    return
  }
  retryCount.value += 1
  syncState.value = 'retrying'
  scheduleRetry()
}

async function pushLocal(key: string, cid: string, allowCreateRetry = true): Promise<void> {
  const localRevision = doc.revision
  const baseRevision = doc.baseRevision ?? 0
  const payload = snapshotCloudDoc(doc)
  beginSyncActivity()
  const result = await saveWhiteboardRemote(activeCloudKey, cid, baseRevision, payload)
  if (!alive || activeKey !== key) return
  const remoteDoc = sanitizeDoc(result.doc)
  if (result.conflict) {
    if (result.revision === 0 && !hasWhiteboardContent(remoteDoc)) {
      if (!allowCreateRetry) {
        openConflict(remoteDoc, 0)
        return
      }
      doc = { ...doc, baseRevision: 0 }
      await saveLocalDoc(key)
      await pushLocal(key, cid, false)
      return
    }
    if (sameWhiteboardDoc(payload, remoteDoc)) {
      const unchanged = doc.revision === localRevision
      doc = { ...doc, baseRevision: result.revision, pendingSync: unchanged ? false : doc.pendingSync }
      await saveLocalDoc(key)
      if (doc.pendingSync) scheduleSync(600)
      else markSynced()
      return
    }
    // 云端和本机都前进了：同代数就自动合并再推一次（和拉取路径一致），不弹冲突框
    if (remoteDoc.generation === doc.generation) {
      const merged = mergeWhiteboardDocs(doc, remoteDoc)
      if (merged) {
        if (isDrawingNow()) {
          deferredSync = true
          return
        }
        await backupLocalDoc(key)
        await applyLocalDoc({ ...merged, baseRevision: result.revision, pendingSync: true }, key, true)
        await pushLocal(key, cid, false)
        return
      }
    }
    openConflict(remoteDoc, result.revision)
    return
  }
  const unchanged = doc.revision === localRevision
  doc = { ...doc, baseRevision: result.revision, pendingSync: unchanged ? false : true }
  await saveLocalDoc(key)
  if (doc.pendingSync) scheduleSync(600)
  else markSynced()
}

async function reconcileRemote(remote: WhiteboardRemoteState, key: string, cid: string): Promise<void> {
  if (isDrawingNow()) {
    deferredSync = true
    return
  }
  const remoteDoc = sanitizeDoc(remote.doc)
  const remoteRevision = remote.revision
  const localBase = doc.baseRevision ?? 0
  const localHas = hasWhiteboardContent(doc)

  if (props.readOnly) {
    if (remoteRevision > 0 && (localBase !== remoteRevision || !sameWhiteboardDoc(doc, remoteDoc))) {
      if (localHas) await backupLocalDoc(key)
      await applyRemoteDoc(remoteDoc, remoteRevision, key)
    }
    syncState.value = 'readonly'
    return
  }

  if (remoteRevision === 0) {
    if (localHas) {
      if (localBase !== 0) {
        doc = { ...doc, baseRevision: 0 }
        await saveLocalDoc(key)
      }
      await pushLocal(key, cid)
    } else if (localBase !== 0) {
      doc = { ...doc, baseRevision: 0, pendingSync: false }
      await saveLocalDoc(key)
    }
    return
  }

  if (!hasWhiteboardContent(remoteDoc)) {
    // 云端是空的：本机也没内容时只对齐版本号，避免空文档之间来回推送死循环
    if (!hasWhiteboardContent(doc)) {
      if (localBase !== remoteRevision || doc.pendingSync) {
        doc = { ...doc, baseRevision: remoteRevision, pendingSync: false }
        await saveLocalDoc(key)
      }
      return
    }
    // 本机有未上传改动（或从未同步过）才把本机内容推上去；否则说明云端已被清空/撤回，应以云端为准
    if (doc.pendingSync || localBase === 0) {
      doc = { ...doc, baseRevision: remoteRevision, pendingSync: true }
      await saveLocalDoc(key)
      await pushLocal(key, cid)
      return
    }
    await applyRemoteDoc(remoteDoc, remoteRevision, key)
    return
  }

  if (localBase === remoteRevision) {
    if (doc.pendingSync) {
      await pushLocal(key, cid)
      return
    }
    if (!sameWhiteboardDoc(doc, remoteDoc)) await applyRemoteDoc(remoteDoc, remoteRevision, key)
    return
  }

  if (localBase > 0 && !doc.pendingSync) {
    await applyRemoteDoc(remoteDoc, remoteRevision, key)
    return
  }

  if (localBase === 0 && !localHas) {
    await applyRemoteDoc(remoteDoc, remoteRevision, key)
    return
  }

  // 本机有未上传改动、云端也前进了：同代数时自动合并，避免把两边的笔画都丢掉
  if (remoteDoc.generation === doc.generation) {
    const merged = mergeWhiteboardDocs(doc, remoteDoc)
    if (merged) {
      if (isDrawingNow()) {
        deferredSync = true
        return
      }
      await backupLocalDoc(key)
      await applyLocalDoc({ ...merged, baseRevision: remoteRevision, pendingSync: true }, key, true)
      await pushLocal(key, cid)
      return
    }
  }

  openConflict(remoteDoc, remoteRevision)
}

async function syncNow(forcePull = false, quiet = false): Promise<void> {
  if (!alive || !ready.value || conflict.value) return
  if (!cloudEligible.value) {
    syncState.value = 'local'
    return
  }
  if (activePointerId !== null || drawing || erasing) {
    deferredSync = true
    return
  }
  if (syncing) {
    pendingAfterSync = true
    return
  }
  const key = activeKey
  const cid = classId.value
  if (!key || !cid) return
  syncing = true
  pendingAfterSync = false
  if (!quiet) beginSyncActivity()
  const beforeDoc = doc
  try {
    if (props.readOnly) {
      const remote = await fetchWhiteboard(activeCloudKey, cid)
      if (alive && activeKey === key) await reconcileRemote(remote, key, cid)
    } else if (!forcePull && (doc.pendingSync || ((doc.baseRevision ?? 0) === 0 && hasWhiteboardContent(doc)))) {
      await pushLocal(key, cid)
    } else {
      const remote = await fetchWhiteboard(activeCloudKey, cid)
      if (alive && activeKey === key) await reconcileRemote(remote, key, cid)
    }
    // 有实际变化（拉到了新内容 / 合并了）也显示一次「同步完成」
    if (!conflict.value && (syncState.value === 'syncing' || doc !== beforeDoc)) markSynced()
  } catch (error) {
    if (alive && activeKey === key) handleSyncError(error)
  } finally {
    syncing = false
    if (pendingAfterSync) {
      pendingAfterSync = false
      scheduleSync(300)
    }
    if (deferredSync) {
      deferredSync = false
      scheduleSync(400)
    }
  }
}

async function resolveConflict(choice: 'merge' | 'cloud' | 'local'): Promise<void> {
  const current = conflict.value
  if (!current) return
  const key = activeKey
  const cid = classId.value
  if (!cid) return
  if (choice === 'cloud') {
    conflict.value = null
    await backupLocalDoc(key)
    await applyRemoteDoc(current.remoteDoc, current.remoteRevision, key)
    markSynced()
    return
  }
  if (choice === 'merge') {
    const merged = mergeWhiteboardDocs(doc, current.remoteDoc)
    if (!merged) return
    conflict.value = null
    await backupLocalDoc(key)
    await applyLocalDoc({ ...merged, baseRevision: current.remoteRevision, pendingSync: true }, key, true)
    void syncNow()
    return
  }
  conflict.value = null
  await backupRemoteDoc(key, current.remoteDoc, current.remoteRevision)
  doc = { ...doc, baseRevision: current.remoteRevision, pendingSync: true }
  await saveLocalDoc(key)
  void syncNow()
}

const LEGACY_MIGRATED_PREFIX = 'sf.whiteboard.migrated.'

async function migrateLegacyDoc(key: string): Promise<void> {
  if (!key.startsWith('class:') || typeof localStorage === 'undefined') return
  const marker = LEGACY_MIGRATED_PREFIX + key
  try {
    if (localStorage.getItem(marker)) return
  } catch {
    return
  }
  try {
    const legacy = await loadWhiteboard(props.cardKey)
    const current = await loadWhiteboard(key)
    if (hasWhiteboardContent(legacy) && !hasWhiteboardContent(current)) {
      await saveWhiteboard(key, { ...sanitizeDoc(legacy), baseRevision: 0, pendingSync: true })
    }
    localStorage.setItem(marker, '1')
  } catch {
    // 迁移失败不阻塞使用，下次挂载再试
  }
}

/** 中断当前绘制：切后台、失焦、指针取消时调用，避免状态卡死 */
function cancelDrawing(): void {
  // 橡皮擦已经删掉的笔画必须生成撤销记录：否则数据已改、却无法撤销
  if (erasing && erased.length) {
    actions.push({ type: 'erase', items: erased })
    dirty = true
    persistHistory()
    void persist()
    scheduleSync()
  }
  drawing = null
  erasing = false
  activePointerId = null
  erased = []
}

function onPointerDown(event: PointerEvent): void {
  if (props.disabled || !ready.value || !started.value) return
  if (activePointerId !== null) return
  const canvas = canvasRef.value
  if (!canvas) return
  try {
    canvas.setPointerCapture(event.pointerId)
  } catch {
    // 指针已经抬起等极端情况：不捕获也能在画布内继续画
  }
  activePointerId = event.pointerId
  const point = eventPoint(event)
  if (tool.value === 'eraser') {
    erasing = true
    erased = []
    eraseAt(point)
    return
  }
  drawing = { id: newStrokeId(), color: cssColor(), width: widthRatio.value, points: [point] }
  drawSegment(drawing)
}

function onPointerMove(event: PointerEvent): void {
  if (props.disabled) return
  if (activePointerId !== null && event.pointerId !== activePointerId) return
  const point = eventPoint(event)
  if (erasing) {
    eraseAt(point)
    return
  }
  if (!drawing) return
  const last = drawing.points[drawing.points.length - 1]!
  const el = wrapRef.value
  const w = el?.clientWidth ?? 1
  const h = el?.clientHeight ?? 1
  // 距离过近的点丢弃，控制点数上限
  if (Math.hypot((point.x - last.x) * w, (point.y - last.y) * h) < 1) return
  if (drawing.points.length < MAX_POINTS_PER_STROKE) drawing.points.push(point)
  drawSegment(drawing)
}

function onPointerUp(event?: PointerEvent): void {
  if (event && activePointerId !== null && event.pointerId !== activePointerId) return
  activePointerId = null
  if (drawing) {
    doc.strokes.push(drawing)
    actions.push({ type: 'add', stroke: drawing })
    doc = trimDoc(doc)
    drawing = null
    dirty = true
    persistHistory()
    strokeCount.value = doc.strokes.length
    void persist()
    scheduleSync()
  }
  if (erasing) {
    if (erased.length) {
      actions.push({ type: 'erase', items: erased })
      dirty = true
      persistHistory()
      void persist()
      scheduleSync()
    }
    erased = []
    erasing = false
  }
}

function onLostCapture(): void {
  cancelDrawing()
}

function handleVisibility(): void {
  cancelDrawing()
  if (document.visibilityState === 'hidden') {
    // 切走前把未保存的笔画落盘（移动端 beforeunload 不可靠）
    void persist().then(() => {
      if (doc.pendingSync) void syncNow()
    })
    return
  }
  // 回到前台：画布可能被清空/尺寸变化，重绘一次
  resizeCanvas()
  if (cloudEligible.value) void syncNow(true)
  void flushInactivePages()
}

function handleOnline(): void {
  if (!cloudEligible.value) return
  retryCount.value = 0
  syncError.value = ''
  syncState.value = 'idle'
  void syncNow(true)
  void flushInactivePages()
}

function handleOffline(): void {
  if (!cloudEligible.value) return
  if (!(doc.pendingSync || syncState.value === 'syncing' || syncState.value === 'retrying')) return
  syncError.value = '网络未连接，联网后自动重试'
  retryCount.value = Math.max(1, retryCount.value)
  syncState.value = 'retrying'
  // 离线也走真实的重试计时（请求会立刻失败并继续退避），而不是只显示「正在重试」却不再尝试
  scheduleRetry()
}

function handleBoardChange(event: { scope: string; actor?: string }): void {
  if (event.scope !== 'whiteboard' || !cloudEligible.value || !ready.value) return
  // 自己刚推上去的广播不用再拉一次
  if (event.actor && event.actor === session.device?.id) return
  if (conflict.value || syncing) {
    pendingAfterSync = true
    return
  }
  if (activePointerId !== null || drawing || erasing) {
    deferredSync = true
    return
  }
  void syncNow(true)
}

function undo(): void {
  const action = actions.pop()
  if (!action) {
    canUndo.value = false
    return
  }
  if (action.type === 'add') {
    const index = doc.strokes.findIndex((s) => s.id === action.stroke.id)
    if (index >= 0) doc.strokes.splice(index, 1)
    // 撤销新增 = 删除这一笔：写入墓碑，避免云端合并时把已撤回的笔画复活
    if (!doc.deleted.includes(action.stroke.id)) doc.deleted.push(action.stroke.id)
  } else if (action.type === 'erase') {
    for (const item of action.items.slice().sort((a, b) => a.index - b.index)) {
      doc.strokes.splice(Math.min(item.index, doc.strokes.length), 0, item.stroke)
    }
    doc.deleted = doc.deleted.filter((id) => !action.items.some((item) => item.stroke.id === id))
  } else {
    doc = { ...doc, generation: action.generation, strokes: action.strokes, deleted: action.deleted }
  }
  dirty = true
  persistHistory()
  strokeCount.value = doc.strokes.length
  redraw()
  void persist()
  scheduleSync()
}

function clearAll(): void {
  if (!doc.strokes.length) return
  actions.push({ type: 'clear', strokes: [...doc.strokes], deleted: [...doc.deleted], generation: doc.generation })
  persistHistory()
  // 清空 = 新代数：旧代数的笔画不再保留（也防止旧设备离线数据被静默合并回来）
  doc = { ...doc, generation: doc.generation + 1, strokes: [], deleted: [] }
  strokeCount.value = 0
  canUndo.value = true
  dirty = true
  // 清空是「重新开始」的意图：把画布重新锁上，按钮回来，避免误触又画上
  started.value = false
  redraw()
  void persist()
  scheduleSync()
}

function toggleWidth(): void {
  widthRatio.value = widthRatio.value === THIN ? THICK : THIN
}

// ---------- 工具条淡入淡出（鼠标 / 触屏统一：不在菜单上 70%，在菜单上 100%） ----------
/** 触屏抬手后保持 100% 一段时间再淡出，避免点一下瞬间变透明 */
const TOOLS_FADE_DELAY = 2200
let toolsFadeTimer: number | undefined
function clearToolsFade(): void {
  if (toolsFadeTimer !== undefined) {
    window.clearTimeout(toolsFadeTimer)
    toolsFadeTimer = undefined
  }
}
function scheduleToolsFade(): void {
  clearToolsFade()
  toolsFadeTimer = window.setTimeout(() => {
    toolsFadeTimer = undefined
    if (!menuOpen.value) toolsActive.value = false
  }, TOOLS_FADE_DELAY)
}
function onToolsEnter(event: PointerEvent): void {
  if (event.pointerType === 'touch') return
  clearToolsFade()
  toolsActive.value = true
}
function onToolsLeave(event: PointerEvent): void {
  if (event.pointerType === 'touch') {
    // 触屏的 pointerleave 在抬手后紧跟触发，不能立刻变透明
    scheduleToolsFade()
    return
  }
  toolsActive.value = false
  // 鼠标移出工具条时顺手收起导出菜单
  menuOpen.value = false
}
function onToolsDown(event: PointerEvent): void {
  clearToolsFade()
  toolsActive.value = true
  // 点工具条上其它按钮时，顺手收起导出菜单
  const target = event.target as Element | null
  if (menuOpen.value && target && !target.closest('.wb-menu') && !target.closest('.wb-menu-toggle')) {
    menuOpen.value = false
  }
}
function onToolsUp(event: PointerEvent): void {
  if (event.pointerType === 'touch') {
    scheduleToolsFade()
    return
  }
  toolsActive.value = false
}
function onDocumentPointerDown(event: PointerEvent): void {
  if (!menuOpen.value) return
  const target = event.target as Node | null
  if (target && toolsRef.value?.contains(target)) return
  menuOpen.value = false
}
function toggleMenu(): void {
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) importError.value = ''
}
function onMenuPng(): void {
  menuOpen.value = false
  void exportImage()
}
function onMenuSvg(): void {
  menuOpen.value = false
  exportSvg()
}
function onMenuJson(): void {
  menuOpen.value = false
  exportJson()
}
function onMenuImport(): void {
  importError.value = ''
  importInputRef.value?.click()
}

/** 导出当前页为 JSON（与服务端存储的文档格式一致，去掉本机同步字段） */
function exportJson(): void {
  const payload = snapshotCloudDoc(doc)
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), '手写板-第' + page.value + '页.json')
}

/** 导入 JSON：替换当前页内容并作为新一批次（generation+1）上传 */
async function onImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0] ?? null
  if (input) input.value = ''
  if (!file) return
  try {
    let raw: unknown
    try {
      raw = JSON.parse(await file.text())
    } catch {
      throw new Error('不是有效的 JSON 文件')
    }
    // 支持两种：导出的文档本身，或 { doc: {...} } 包装
    const source =
      raw && typeof raw === 'object' && !Array.isArray(raw) && 'doc' in (raw as Record<string, unknown>)
        ? (raw as { doc: unknown }).doc
        : raw
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('文件内容不是手写板文档')
    // 严格按服务端 schema 校验（避免「本机导入成功、上传云端 400」）
    const checked = validateWhiteboardDoc(source)
    if (!checked.ok) throw new Error('文件校验失败：' + checked.message)
    if (checked.doc.strokes.length === 0) throw new Error('文件里没有可导入的笔画')
    const parsed: WhiteboardDoc = { ...checked.doc, baseRevision: 0, pendingSync: false }
    const next = trimDoc(parsed)
    cancelDrawing()
    actions = []
    canUndo.value = false
    await saveHistory(activeKey, [])
    doc = {
      ...next,
      generation: Math.max(next.generation, doc.generation) + 1,
      revision: Math.max(doc.revision, next.revision) + 1,
      baseRevision: doc.baseRevision ?? 0,
      pendingSync: true,
      updatedAt: Date.now(),
    }
    dirty = false
    strokeCount.value = doc.strokes.length
    started.value = true
    importError.value = ''
    menuOpen.value = false
    redraw()
    await saveLocalDoc(activeKey)
    void syncNow()
  } catch (error) {
    importError.value = error instanceof Error ? error.message : '导入失败'
  }
}

// ---------- 多页（每班最多 PAGE_MAX 页） ----------
async function loadActivePage(target: number): Promise<void> {
  // 离开的旧页还有没上传的改动：登记到后台补传队列（切页后旧页的定时器会被清掉）
  if (activeKey && activeClassId && activeKey !== pageStorageKey(target) && doc.pendingSync) {
    inactivePending.set(activeKey, { cloudKey: activeCloudKey, classId: activeClassId })
  }
  cancelDrawing()
  ready.value = false
  conflict.value = null
  menuOpen.value = false
  importError.value = ''
  // 旧页面的待同步定时器作废，避免串页（旧页待同步已转交 inactivePending）
  if (pushTimer !== undefined) {
    window.clearTimeout(pushTimer)
    pushTimer = undefined
  }
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
  if (syncedTimer !== undefined) {
    window.clearTimeout(syncedTimer)
    syncedTimer = undefined
  }
  retryDelay = 1500
  retryCount.value = 0
  syncError.value = ''
  page.value = target
  writeSavedPage(target)
  const key = pageStorageKey(target)
  activeKey = key
  activeCloudKey = pageCloudKey(target)
  activeClassId = classId.value ?? ''
  if (target === 1) await migrateLegacyDoc(key)
  if (!alive || activeKey !== key) return
  doc = await loadWhiteboard(key)
  actions = await loadHistory(key)
  if (!alive || activeKey !== key) return
  canUndo.value = actions.length > 0
  strokeCount.value = doc.strokes.length
  // 手机 / 平板：载入/刷新一律先锁画布（即使有笔记也显示「开始书写」）；
  // 一体机 / 桌面：有笔记就直接可写，不显示按钮（空页仍会显示按钮）
  started.value = lockCanvasOnLoad() ? false : doc.strokes.length > 0
  dirty = false
  syncState.value = 'idle'
  redraw()
  ready.value = true
  void syncNow(true, true)
  void flushInactivePages()
}

/** 翻页：先落盘当前页，再载入目标页 */
async function goPage(next: number): Promise<void> {
  if (next === page.value || next < 1 || next > PAGE_MAX) return
  if (!ready.value || conflict.value || syncing || isDrawingNow()) return
  const ok = await persist()
  if (!ok) return // 本机保存失败：留在当前页，不能把内存里的笔迹换成别的页
  if (!alive || next === page.value) return
  await loadActivePage(next)
}

/** 旧页后台补传：只处理已放下的页面，不碰当前页的 doc / 同步状态 */
async function flushInactivePage(key: string, info: { cloudKey: string; classId: string }): Promise<void> {
  if (key === activeKey) return
  try {
    const stored = await loadWhiteboard(key)
    if (!stored.pendingSync) {
      inactivePending.delete(key)
      return
    }
    const result = await saveWhiteboardRemote(info.cloudKey, info.classId, stored.baseRevision ?? 0, snapshotCloudDoc(stored))
    if (key === activeKey) return
    // 等待期间这页又被改过（比如用户翻回来了）：不要覆盖新的待同步状态
    const latest = await loadWhiteboard(key)
    if (latest.revision !== stored.revision) return
    const sameRemote = result.conflict && sameWhiteboardDoc(stored, sanitizeDoc(result.doc))
    if (!result.conflict || sameRemote) {
      await saveWhiteboard(key, { ...latest, baseRevision: result.revision, pendingSync: false })
      inactivePending.delete(key)
    }
    // 有冲突且内容不同：保留 pendingSync，等用户打开该页时走合并 / 冲突提示
  } catch {
    // 网络失败等：保留 pending，联网 / 下次轮询再试
  }
}

async function flushInactivePages(): Promise<void> {
  if (!inactivePending.size) return
  for (const [key, info] of [...inactivePending]) {
    await flushInactivePage(key, info)
  }
}

function downloadBlob(blob: Blob | null, name: string): void {
  if (!blob) return
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function exportImage(): Promise<void> {
  const canvas = canvasRef.value
  if (!canvas) return
  const out = document.createElement('canvas')
  out.width = canvas.width
  out.height = canvas.height
  const context = out.getContext('2d')
  if (!context) return
  // 透明底导出会变黑：先铺卡片底色，取不到就用主题 surface
  const bg = getComputedStyle(wrapRef.value ?? document.documentElement).backgroundColor
  const transparent = !bg || bg === 'transparent' || bg.endsWith(', 0)')
  const surface = getComputedStyle(document.documentElement).getPropertyValue('--v-theme-surface').trim()
  context.fillStyle = !transparent ? bg : surface ? 'rgb(' + surface + ')' : '#ffffff'
  context.fillRect(0, 0, out.width, out.height)
  context.drawImage(canvas, 0, 0)
  downloadBlob(await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png')), '手写板.png')
}

function exportSvg(): void {
  const el = wrapRef.value
  const w = el?.clientWidth ?? 1
  const h = el?.clientHeight ?? 1
  const svg = strokesToSvg(doc, h / Math.max(1, w))
  downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), '手写板.svg')
}

watch(() => props.disabled, (disabled) => {
  if (disabled) cancelDrawing()
})

watch(storageKey, async () => {
  if (!alive) return
  await persist()
  if (!alive) return
  await loadActivePage(readSavedPage())
})

onMounted(async () => {
  alive = true
  document.addEventListener('visibilitychange', handleVisibility)
  document.addEventListener('pointerdown', onDocumentPointerDown)
  window.addEventListener('blur', cancelDrawing)
  window.addEventListener('online', handleOnline)
  window.addEventListener('offline', handleOffline)
  resizeCanvas()
  await loadActivePage(readSavedPage())
  if (!alive) return
  stopRealtime = onBoardChange(handleBoardChange)
  stopRealtimeStatus = onRealtimeStatus((online) => {
    if (online && cloudEligible.value) void syncNow(true)
  })
  pollTimer = window.setInterval(() => {
    void flushInactivePages()
    if (document.hidden || conflict.value || syncing || !ready.value || !cloudEligible.value) return
    if (!isRealtimeConnected()) void syncNow(true, true)
  }, 15000)
  ro = new ResizeObserver(() => resizeCanvas())
  if (wrapRef.value) ro.observe(wrapRef.value)
})

onBeforeUnmount(() => {
  alive = false
  document.removeEventListener('visibilitychange', handleVisibility)
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  window.removeEventListener('blur', cancelDrawing)
  window.removeEventListener('online', handleOnline)
  window.removeEventListener('offline', handleOffline)
  if (pushTimer !== undefined) window.clearTimeout(pushTimer)
  if (retryTimer !== undefined) window.clearTimeout(retryTimer)
  if (syncedTimer !== undefined) window.clearTimeout(syncedTimer)
  if (toolsFadeTimer !== undefined) window.clearTimeout(toolsFadeTimer)
  if (pollTimer !== undefined) window.clearInterval(pollTimer)
  pushTimer = undefined
  retryTimer = undefined
  syncedTimer = undefined
  toolsFadeTimer = undefined
  pollTimer = undefined
  stopRealtime?.()
  stopRealtime = null
  stopRealtimeStatus?.()
  stopRealtimeStatus = null
  ro?.disconnect()
  ro = null
  void persist()
})
</script>

<style scoped>
.whiteboard {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 120px;
  border-radius: inherit;
  overflow: hidden;
}

.whiteboard-canvas {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  z-index: 1;
  /* 只在画布内阻止滚动，画布外照常滚动看板 */
  touch-action: none;
  cursor: crosshair;
}

.whiteboard-start,
.whiteboard-tools,
.whiteboard-sync,
.whiteboard-readonly,
.whiteboard-warn,
.whiteboard-conflict {
  z-index: 2;
}

/* 未点「开始书写」前画布不接收指针：从卡片上滑过照常滚动页面、不会误写 */
.whiteboard-canvas.is-idle {
  pointer-events: none;
  touch-action: auto;
  cursor: default;
}

.whiteboard--eraser .whiteboard-canvas {
  cursor: cell;
}

.whiteboard-readonly {
  position: absolute;
  top: 6px;
  left: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.6;
  color: inherit;
  opacity: 0.75;
  background: rgba(127, 127, 127, 0.2);
  pointer-events: none;
}

.whiteboard-sync {
  position: absolute;
  right: 8px;
  bottom: 6px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: calc(100% - 16px);
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.6;
  color: inherit;
  opacity: 0.82;
  background: rgba(127, 127, 127, 0.18);
  pointer-events: none;
  white-space: nowrap;
  overflow: hidden;
}

.wb-sync-detail {
  opacity: 0.8;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wb-sync-detail::before {
  content: '· ';
}

.whiteboard-sync.is-retrying,
.whiteboard-sync.is-error {
  opacity: 1;
}

.wb-sync-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.7;
}

.whiteboard-sync.is-retrying .wb-sync-dot,
.whiteboard-sync.is-error .wb-sync-dot {
  background: #f59e0b;
}

.whiteboard-sync.is-error .wb-sync-dot {
  background: #ef4444;
}

.whiteboard-sync.is-error .wb-sync-dot,
.whiteboard-sync.is-conflict .wb-sync-dot {
  background: #ef4444;
}

.whiteboard-sync.is-synced .wb-sync-dot {
  background: #22c55e;
  opacity: 1;
}

.whiteboard-sync.is-syncing .wb-sync-dot {
  animation: wb-sync-pulse 1s ease-in-out infinite;
}

@keyframes wb-sync-pulse {
  0%,
  100% {
    opacity: 0.3;
  }

  50% {
    opacity: 1;
  }
}

.whiteboard-warn {
  position: absolute;
  left: 6px;
  bottom: 28px;
  padding: 1px 6px;
  border-radius: 6px;
  font-size: 11px;
  color: #fff;
  background: rgba(220, 38, 38, 0.75);
  pointer-events: none;
}

.whiteboard-conflict {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  background: rgba(15, 23, 42, 0.38);
  backdrop-filter: blur(2px);
}

.wb-conflict-card {
  width: 100%;
  max-width: 340px;
  max-height: 100%;
  overflow: auto;
  padding: 12px;
  border-radius: 12px;
  font-size: 12px;
  line-height: 1.5;
  color: rgb(var(--v-theme-on-surface, 17, 24, 39));
  background: rgb(var(--v-theme-surface, 255, 255, 255));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}

.wb-conflict-title {
  margin-bottom: 4px;
  font-size: 13px;
  font-weight: 600;
}

.wb-conflict-desc {
  opacity: 0.82;
}

.wb-conflict-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.wb-conflict-btn {
  padding: 4px 10px;
  border-radius: 8px;
  font-size: 12px;
  color: inherit;
  background: rgba(127, 127, 127, 0.18);
}

.wb-conflict-btn.is-primary {
  color: #fff;
  background: #2563eb;
}

.wb-conflict-tip {
  margin-top: 8px;
  font-size: 11px;
  opacity: 0.65;
}

.whiteboard-start {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.wb-start-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 13px;
  color: inherit;
  opacity: 0.8;
  background: rgba(127, 127, 127, 0.18);
  pointer-events: auto;
}

.wb-start-btn:hover {
  opacity: 1;
}

.whiteboard-tools {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 2px;
  /* 卡片窄时换行，而不是被 overflow 裁掉两端 */
  max-width: calc(100% - 8px);
  padding: 2px 3px;
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.06);
  backdrop-filter: blur(8px);
  /* 指针不在菜单上时 30% 不透明（用户要求）；移上去 / 菜单展开 / 触屏刚点完时 100% */
  opacity: 0.3;
  transition: opacity 0.15s;
  z-index: 3;
}

.whiteboard-tools.is-active,
.whiteboard-tools.is-menu-open {
  opacity: 1;
}

.wb-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 5;
  display: flex;
  flex-direction: column;
  min-width: 120px;
  padding: 4px;
  border-radius: 10px;
  background: rgba(20, 20, 22, 0.82);
  color: #fff;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
  backdrop-filter: blur(10px);
}

.wb-menu-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: inherit;
  text-align: left;
  white-space: nowrap;
}

.wb-menu-item:hover {
  background: rgba(255, 255, 255, 0.12);
}

.wb-menu-item:disabled {
  opacity: 0.35;
}

.wb-menu-error {
  max-width: 180px;
  padding: 4px 8px;
  font-size: 11px;
  line-height: 1.4;
  color: #fca5a5;
  white-space: normal;
}

.wb-file-input {
  display: none;
}

.wb-pager {
  position: absolute;
  left: 6px;
  bottom: 4px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 4px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.5;
  color: inherit;
  opacity: 0.85;
  background: rgba(127, 127, 127, 0.18);
}

.wb-pager-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  opacity: 0.8;
}

.wb-pager-btn:disabled {
  opacity: 0.3;
}

.wb-pager-num {
  min-width: 24px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.wb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  overflow: hidden;
  border-radius: 6px;
  color: inherit;
  opacity: 0.7;
}

.wb-btn:hover,
.wb-btn.is-on {
  opacity: 1;
  background: rgba(127, 127, 127, 0.16);
}

.wb-btn:disabled {
  opacity: 0.3;
}

.wb-dot {
  flex: 0 0 12px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1px solid rgba(127, 127, 127, 0.4);
}

.wb-dot.is-on {
  outline: 2px solid currentColor;
  outline-offset: 1px;
}

/* 白色/浅色圆点在亮底上要描边 */
.wb-dot {
  box-shadow: inset 0 0 0 1px rgba(127, 127, 127, 0.35);
}

.wb-sep {
  flex: 0 0 1px;
  width: 1px;
  height: 12px;
  background: rgba(127, 127, 127, 0.3);
}

.wb-width {
  display: block;
  border-radius: 50%;
  background: currentColor;
}
</style>
