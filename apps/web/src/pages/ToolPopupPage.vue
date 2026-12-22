<template>
  <div class="tool-popup">
    <RandomPicker v-if="kind === 'random'" v-model="open" :students="students" />

    <HomeworkDialog
      v-else-if="kind === 'homework'"
      ref="homeworkRef"
      v-model="open"
      :subject-name="homeworkTitle"
      :content="homeworkContent"
      :version="homeworkVersion"
      @save="saveHomework"
    />

    <TimeCardFullscreen
      v-else
      v-model="open"
      compact
      :initial-mode="kind === 'stopwatch' ? 'stopwatch' : 'timer'"
      @minimize="closeWindow"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 悬浮球工具悬浮窗：随机点名 / 布置作业 / 计时器 / 秒表。
 *
 * 由主进程 toolWindow.ts 以 `index.html?floatingTool=<kind>` 打开，
 * 窗口是透明无边框、常驻置顶的悬浮窗；这里只挂载一个卡片式对话框，
 * 不渲染看板本身，也不渲染桌面标题栏。关闭对话框即关闭窗口。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HomeworkDialog from '@/components/HomeworkDialog.vue'
import RandomPicker from '@/components/RandomPicker.vue'
import TimeCardFullscreen from '@/components/TimeCardFullscreen.vue'
import { useBoardStore } from '@/stores/board'
import { getDesktopBridge } from '@/lib/platform/desktop'

type ToolKind = 'random' | 'homework' | 'timer' | 'stopwatch'

const props = defineProps<{ kind: ToolKind; subjectId?: string }>()

const board = useBoardStore()
const open = ref(true)
const homeworkRef = ref<InstanceType<typeof HomeworkDialog> | null>(null)

const students = computed(() => board.students)

const subject = computed(() => board.subjects.find((item) => item.id === props.subjectId) ?? null)
const homeworkTitle = computed(() => subject.value?.name ?? '布置作业')
const homeworkContent = computed(() =>
  props.subjectId ? (board.homeworkMap[props.subjectId]?.content ?? '') : '',
)
const homeworkVersion = computed(() =>
  props.subjectId ? board.homeworkMap[props.subjectId]?.version : undefined,
)

/** 与主进程 toolWindow.ts 的 PANEL_GUTTER 保持一致：卡片四周的透明阴影留白 */
const PANEL_GUTTER = 20
/** 与 ToolPopupPage 的全局样式一致：卡片四周留白 */
const GUTTER_CSS = '20px'

// 在挂载前同步打上标记，避免首帧闪出 Vuetify 的主题底色
const rootElement = document.documentElement
rootElement.classList.add('floating-tool')
rootElement.dataset.floatingTool = props.kind
rootElement.style.setProperty('--floating-tool-gutter', GUTTER_CSS)

let observed: HTMLElement | null = null
let resizeObserver: ResizeObserver | null = null
let measureFrame = 0
let bindFrame = 0
let bindAttempts = 0
let lastWidth = 0
let lastHeight = 0

/** 对话框内容被 teleport 到 body 下，取当前可见卡片（v-card 或计时卡片）量尺寸 */
function findPanel(): HTMLElement | null {
  const panels = document.querySelectorAll<HTMLElement>(
    '.v-overlay__content > .v-card, .v-overlay__content > .fs-root',
  )
  for (const panel of panels) {
    if (panel.offsetWidth > 0 && panel.offsetHeight > 0) return panel
  }
  return null
}

function reportSize(): void {
  measureFrame = 0
  if (!observed || !observed.isConnected) return
  const width = Math.ceil(observed.offsetWidth) + PANEL_GUTTER * 2
  const height = Math.ceil(observed.offsetHeight) + PANEL_GUTTER * 2
  if (width <= PANEL_GUTTER * 2 || height <= PANEL_GUTTER * 2) return
  if (width === lastWidth && height === lastHeight) return
  lastWidth = width
  lastHeight = height
  const bridge = getDesktopBridge()
  if (!bridge || typeof bridge.tool?.resize !== 'function') return
  void bridge.tool.resize(width, height).catch(() => undefined)
}

function scheduleMeasure(): void {
  if (measureFrame) cancelAnimationFrame(measureFrame)
  measureFrame = requestAnimationFrame(reportSize)
}

function bindPanel(panel: HTMLElement): void {
  if (observed === panel) {
    scheduleMeasure()
    return
  }
  resizeObserver?.disconnect()
  observed = panel
  if (typeof ResizeObserver === 'undefined') {
    scheduleMeasure()
    return
  }
  resizeObserver = new ResizeObserver(scheduleMeasure)
  resizeObserver.observe(panel)
  scheduleMeasure()
}

/** 对话框懒渲染 / 过渡期间卡片可能晚几帧才出现，等它挂上 DOM 再开始量 */
function tryBindPanel(): void {
  bindFrame = 0
  const panel = findPanel()
  if (panel) {
    bindPanel(panel)
    return
  }
  if (bindAttempts < 90) {
    bindAttempts += 1
    bindFrame = requestAnimationFrame(tryBindPanel)
  }
}

onMounted(() => {
  // 悬浮窗没有主窗口的内存态，先从数据源（云端或本地缓存）拉一次
  if (!board.loaded && !board.loading) void board.refresh()
  void nextTick(() => {
    bindFrame = requestAnimationFrame(tryBindPanel)
  })
})

onBeforeUnmount(() => {
  if (measureFrame) cancelAnimationFrame(measureFrame)
  if (bindFrame) cancelAnimationFrame(bindFrame)
  resizeObserver?.disconnect()
  rootElement.classList.remove('floating-tool')
  delete rootElement.dataset.floatingTool
  rootElement.style.removeProperty('--floating-tool-gutter')
})

// 对话框一关就收窗口：悬浮窗只服务于这一次操作
watch(open, (value) => {
  if (!value) closeWindow()
})

function closeWindow(): void {
  // Chromium 忽略非脚本打开窗口的 window.close()，桌面端必须让主进程关掉自己
  const bridge = getDesktopBridge()
  if (bridge?.tool?.close) {
    void bridge.tool.close().catch(() => window.close())
    return
  }
  window.close()
}

async function saveHomework(content: string): Promise<void> {
  if (!props.subjectId) return
  const next = content.trim()
  try {
    homeworkRef.value?.setSaving(true)
    await board.saveHomework(props.subjectId, next)
    homeworkRef.value?.setSaving(false)
    open.value = false
  } catch (error) {
    homeworkRef.value?.setSaving(false)
    homeworkRef.value?.setError(error instanceof Error ? error.message : '保存失败')
  }
}
</script>

<style scoped>
.tool-popup {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  background: transparent;
}

/* ===== 悬浮工具窗的全局外观 ===== */
:global(html.floating-tool),
:global(html.floating-tool body),
:global(html.floating-tool #app),
:global(html.floating-tool .v-application),
:global(html.floating-tool .v-application__wrap) {
  background: transparent !important;
  min-height: 0 !important;
}

/* 去掉 Vuetify 的鼠标穿透层与背景遮罩：窗口里只留居中的卡片 */
:global(html.floating-tool .v-overlay__scrim) {
  display: none !important;
}

/* 窗口尺寸 = 卡片尺寸 + 两侧透明留白；卡片由 .v-overlay 居中对齐 */
:global(html.floating-tool .v-dialog > .v-overlay__content) {
  width: 640px !important;
  max-width: calc(100vw - var(--floating-tool-gutter, 20px) * 2) !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
}

:global(html.floating-tool[data-floating-tool='random'] .v-dialog > .v-overlay__content) {
  width: 640px !important;
}

:global(html.floating-tool[data-floating-tool='homework'] .v-dialog > .v-overlay__content) {
  width: 680px !important;
}

:global(html.floating-tool[data-floating-tool='timer'] .v-dialog > .v-overlay__content),
:global(html.floating-tool[data-floating-tool='stopwatch'] .v-dialog > .v-overlay__content) {
  width: 560px !important;
}

/* 卡片自身负责圆角、阴影与内部滚动 */
:global(html.floating-tool .v-dialog > .v-overlay__content > .v-card),
:global(html.floating-tool .v-dialog > .v-overlay__content > .fs-root) {
  border-radius: 18px !important;
  max-height: calc(100vh - var(--floating-tool-gutter, 20px) * 2) !important;
  overflow-y: auto !important;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.38), 0 2px 8px rgba(0, 0, 0, 0.24) !important;
  scrollbar-width: thin;
}

:global(html.floating-tool .v-dialog > .v-overlay__content > .fs-root) {
  border-radius: 18px !important;
}

/* 计时卡片的 compact 形态原先按 86vh 限制高度，悬浮窗里改为跟随窗口高度 */
:global(html.floating-tool .fs-root--compact) {
  max-height: calc(100vh - var(--floating-tool-gutter, 20px) * 2) !important;
}

/* 可拖动标题栏：整行留作拖动区，按钮和输入控件恢复点击 */
:global(html.floating-tool .v-overlay__content > .v-card .v-card-title),
:global(html.floating-tool .fs-tabs) {
  -webkit-app-region: drag;
  user-select: none;
  cursor: move;
}

:global(html.floating-tool .v-overlay__content .v-btn),
:global(html.floating-tool .v-overlay__content .v-field),
:global(html.floating-tool .v-overlay__content .v-input),
:global(html.floating-tool .v-overlay__content .v-textarea),
:global(html.floating-tool .v-overlay__content input),
:global(html.floating-tool .v-overlay__content textarea),
:global(html.floating-tool .fs-tabs .v-btn) {
  -webkit-app-region: no-drag;
}

:global(html.floating-tool .v-overlay__content .v-card-title .v-btn),
:global(html.floating-tool .v-overlay__content .v-card-actions .v-btn) {
  cursor: pointer;
}
</style>
