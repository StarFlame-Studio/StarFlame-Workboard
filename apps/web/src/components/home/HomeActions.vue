<template>
  <div class="home-actions-wrap">
    <div
      ref="rowRef"
      class="home-actions d-flex flex-wrap align-center mt-4"
      :class="{ 'is-editing': editing }"
    >
      <LiquidGlassPill v-if="!synced">
        <v-btn :loading="loadingUpload" class="act act-upload" @click="$emit('upload')"> 上传 </v-btn>
      </LiquidGlassPill>

      <div
        v-for="action in displayActions"
        :key="action.id"
        class="action-item"
        :class="{
          'is-editing': editing,
          'is-hidden': editing && !isActionVisible(action.id),
          'is-dragging': editing && drag?.id === action.id && drag?.moved,
        }"
        :data-action-id="action.id"
        @pointerdown="onActionPointerDown($event, action.id)"
        @pointermove="onActionPointerMove"
        @pointerup="onActionPointerUp"
        @pointercancel="onActionPointerCancel"
      >
        <LiquidGlassPill>
          <v-btn
            :append-icon="action.appendIcon"
            :class="['act', 'act-' + action.id]"
            :data-tutorial-anchor="action.tutorialAnchor"
            :prepend-icon="actionIcon(action)"
            @click="runAction(action.id)"
          >
            {{ actionLabel(action) }}
          </v-btn>
        </LiquidGlassPill>
        <img v-if="sheepIds.includes(action.id)" class="action-sheep" src="@/assets/new-year-sheep.svg" alt="" draggable="false" />
        <span v-if="editing" class="action-edit-mark" aria-hidden="true">
          <span v-if="isActionVisible(action.id)" class="action-edit-minus"></span>
          <v-icon v-else size="18">mdi-plus-circle-outline</v-icon>
        </span>
      </div>

      <LiquidGlassPill v-if="showTestCardButton">
        <v-btn class="act act-test" prepend-icon="mdi-test-tube" @click="$emit('add-test-card')">
          添加测试卡片
        </v-btn>
      </LiquidGlassPill>
    </div>
    <div v-if="editing" class="actions-edit-hint">拖动按钮调整顺序，点按钮添加或移除</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import LiquidGlassPill from '@/components/ui/LiquidGlassPill.vue'
import {
  addCardToLayout,
  cardVisible,
  moveCard,
  removeCardFromLayout,
  sortByLayout,
} from '@/lib/boardLayout'

type ActionId = 'sync' | 'fullscreen' | 'random' | 'exam' | 'list' | 'transfer'

interface ActionDef {
  id: ActionId
  key: string
  label: string
  icon: string
  appendIcon?: string
  tutorialAnchor?: string
}

const ACTIONS: ActionDef[] = [
  { id: 'sync', key: 'action-sync', label: '同步完成', icon: 'mdi-check-circle-outline' },
  { id: 'fullscreen', key: 'action-fullscreen', label: '全屏', icon: 'mdi-fullscreen' },
  { id: 'random', key: 'action-random', label: '随机点名', icon: 'mdi-account-question', appendIcon: 'mdi-dice-multiple', tutorialAnchor: 'random-btn' },
  { id: 'exam', key: 'action-exam', label: '考试看板', icon: 'mdi-calendar-check', tutorialAnchor: 'exam-btn' },
  { id: 'list', key: 'action-list', label: '列表', icon: 'mdi-list-box' },
  { id: 'transfer', key: 'action-transfer', label: '导入导出', icon: 'mdi-swap-vertical-bold' },
]
const ALL_ACTION_KEYS = ACTIONS.map((action) => action.key)

const props = withDefaults(
  defineProps<{
    newYear?: boolean
    synced?: boolean
    loadingUpload?: boolean
    showRandomPickerButton?: boolean
    showExamScheduleButton?: boolean
    showListCardButton?: boolean
    showFullscreenButton?: boolean
    isFullscreen?: boolean
    showTestCardButton?: boolean
    showTransferButton?: boolean
    editing?: boolean
    availableActionIds?: string[]
  }>(),
  {
    synced: true,
    loadingUpload: false,
    showRandomPickerButton: false,
    showExamScheduleButton: false,
    showListCardButton: true,
    showFullscreenButton: true,
    isFullscreen: false,
    showTestCardButton: false,
    showTransferButton: true,
    editing: false,
    availableActionIds: () => ['sync', 'fullscreen', 'random', 'exam', 'list', 'transfer'],
  },
)

const emit = defineEmits<{
  upload: []
  'show-sync-message': []
  'open-random-picker': []
  'toggle-fullscreen': []
  'add-exam-card': []
  'open-exam-picker': []
  'open-list': []
  'open-transfer': []
  'add-test-card': []
}>()

const rowRef = ref<HTMLElement | null>(null)
const drag = ref<{
  id: ActionId
  pointerId: number
  startX: number
  startY: number
  moved: boolean
} | null>(null)
const dragOrder = ref<ActionId[] | null>(null)

const availableSet = computed(() => new Set(props.availableActionIds))

function actionById(id: ActionId): ActionDef | undefined {
  return ACTIONS.find((action) => action.id === id)
}

/** 班级设置 / 角色给出的默认可见性；本机布局的隐藏与加回再叠在上面 */
function fallbackVisible(id: ActionId): boolean {
  switch (id) {
    case 'sync':
      return true
    case 'fullscreen':
      return props.showFullscreenButton
    case 'random':
      return props.showRandomPickerButton
    case 'exam':
      return props.showExamScheduleButton
    case 'list':
      return props.showListCardButton
    case 'transfer':
      return props.showTransferButton
  }
}

function isActionVisible(id: ActionId): boolean {
  const action = actionById(id)
  return action ? cardVisible(action.key, fallbackVisible(id)) : false
}

/** 可用的按钮按布局顺序排好；角色或功能整体关闭的按钮不在编辑列表里 */
const orderedActions = computed(() =>
  sortByLayout(ACTIONS.filter((action) => availableSet.value.has(action.id))),
)

const displayActions = computed<ActionDef[]>(() => {
  if (!props.editing) return orderedActions.value.filter((action) => isActionVisible(action.id))
  if (!dragOrder.value) return orderedActions.value
  return dragOrder.value
    .map((id) => actionById(id))
    .filter((action): action is ActionDef => Boolean(action) && availableSet.value.has(action!.id))
})

// 每次挂载只抽一次优先级，按钮排序、同步状态变化不会重新抽签。
const sheepOrder = ACTIONS.map(({ id }) => ({ id, rank: Math.random() }))
  .sort((a, b) => a.rank - b.rank).map(({ id }) => id)
const sheepIds = computed<ActionId[]>(() => props.newYear && !props.editing
  ? sheepOrder.filter(id => availableSet.value.has(id) && isActionVisible(id)).slice(0, 2)
  : [])

function actionIcon(action: ActionDef): string {
  if (action.id === 'fullscreen') {
    return props.isFullscreen ? 'mdi-fullscreen-exit' : 'mdi-fullscreen'
  }
  return action.icon
}

function actionLabel(action: ActionDef): string {
  if (action.id === 'fullscreen') return props.isFullscreen ? '退出全屏' : '全屏'
  return action.label
}

function runAction(id: ActionId): void {
  if (props.editing) return
  switch (id) {
    case 'sync':
      emit('show-sync-message')
      break
    case 'fullscreen':
      emit('toggle-fullscreen')
      break
    case 'random':
      emit('open-random-picker')
      break
    case 'exam':
      emit('open-exam-picker')
      break
    case 'list':
      emit('open-list')
      break
    case 'transfer':
      emit('open-transfer')
      break
  }
}

function toggleAction(id: ActionId): void {
  const action = actionById(id)
  if (!action || !props.editing) return
  const fallback = fallbackVisible(id)
  if (isActionVisible(id)) {
    removeCardFromLayout(action.key)
  } else {
    addCardToLayout(action.key, null, ALL_ACTION_KEYS, !fallback)
  }
}

function commitOrder(draggedId: ActionId, order: ActionId[]): void {
  const dragged = actionById(draggedId)
  if (!dragged) return
  const index = order.indexOf(draggedId)
  const next = index >= 0 ? actionById(order[index + 1]) : undefined
  moveCard(dragged.key, next?.key ?? null, ALL_ACTION_KEYS)
}

function onActionPointerDown(event: PointerEvent, id: ActionId): void {
  if (!props.editing || event.button !== 0) return
  const order = displayActions.value.map((action) => action.id)
  drag.value = {
    id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    moved: false,
  }
  dragOrder.value = order
  try {
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  } catch {
    // 某些浏览器在合成事件上不支持捕获，拖动仍然可用
  }
  event.preventDefault()
}

function onActionPointerMove(event: PointerEvent): void {
  const current = drag.value
  if (!current || event.pointerId !== current.pointerId) return
  if (!current.moved) {
    if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 8) return
    current.moved = true
  }
  const row = rowRef.value
  const order = dragOrder.value
  if (!row || !order) return

  let nearest: ActionId | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const element of row.querySelectorAll<HTMLElement>('[data-action-id]')) {
    const id = element.dataset.actionId as ActionId | undefined
    if (!id || !order.includes(id)) continue
    const rect = element.getBoundingClientRect()
    const dx = event.clientX - (rect.left + rect.width / 2)
    const dy = event.clientY - (rect.top + rect.height / 2)
    const distance = dx * dx + dy * dy
    if (distance < bestDistance) {
      bestDistance = distance
      nearest = id
    }
  }
  if (!nearest) return
  const from = order.indexOf(current.id)
  const to = order.indexOf(nearest)
  if (from < 0 || to < 0 || from === to) return
  const nextOrder = [...order]
  nextOrder.splice(from, 1)
  nextOrder.splice(to, 0, current.id)
  dragOrder.value = nextOrder
}

function finishActionPointer(event: PointerEvent, cancelled: boolean): void {
  const current = drag.value
  if (!current || event.pointerId !== current.pointerId) return
  try {
    ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
  } catch {
    // 未捕获时忽略
  }
  const order = dragOrder.value
  drag.value = null
  dragOrder.value = null
  if (cancelled) return
  if (current.moved) {
    if (order) commitOrder(current.id, order)
  } else {
    toggleAction(current.id)
  }
}

function onActionPointerUp(event: PointerEvent): void {
  finishActionPointer(event, false)
}

function onActionPointerCancel(event: PointerEvent): void {
  finishActionPointer(event, true)
}

watch(
  () => props.editing,
  (editing) => {
    if (!editing) {
      drag.value = null
      dragOrder.value = null
    }
  },
)
</script>

<style scoped>
.home-actions {
  gap: 10px;
  padding: 2px 0;
}

.action-item {
  position: relative;
  display: inline-flex;
  flex: none;
  border-radius: 999px;
}

.action-sheep {
  position: absolute;
  width: 28px;
  top: -13px;
  right: 3px;
  transform: rotate(10deg);
  pointer-events: none;
  z-index: 2;
}

.action-item.is-editing {
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.action-item.is-editing:active {
  cursor: grabbing;
}

.action-item.is-editing .lg-pill,
.action-item.is-editing .act {
  pointer-events: none;
}

.action-item.is-hidden {
  opacity: 0.55;
}

.action-item.is-hidden .act {
  filter: grayscale(0.35);
}

.action-item.is-dragging {
  transform: scale(1.05);
  z-index: 2;
}

.action-edit-mark {
  position: absolute;
  top: -8px;
  right: -8px;
  z-index: 3;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--bg-card, rgb(var(--v-theme-surface)));
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
}

.action-edit-minus {
  display: block;
  width: 9px;
  height: 2px;
  border-radius: 999px;
  background: var(--text-1);
}

.actions-edit-hint {
  margin-top: 6px;
  color: var(--text-3);
  font-size: 12px;
}

.home-actions .act {
  flex: none;
  height: 44px !important;
  padding-inline: 20px !important;
  border-radius: 999px !important;
  box-shadow: none !important;
  font-size: var(--fs-base);
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: none;
  transition: transform 0.18s ease, filter 0.18s ease, box-shadow 0.18s ease;
}

.home-actions .act:hover {
  transform: translateY(-2px);
  filter: brightness(1.03);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12) !important;
}

.home-actions .act-upload {
  background: rgba(229, 72, 77, 0.16) !important;
  /* 下面 7 个按钮文字都是 15px 正文：亮色原色叠在自身 14~16% 浅底上只有 2.7~4.0，
     全部换成加深档（实测 4.5~5.6）；暗色原色已达标，个别不到 4.5 的单独提亮 */
  color: #b02f33 !important;
}

.home-actions .act-sync {
  background: rgba(46, 158, 99, 0.14) !important;
  color: #237a4c !important;
}

.home-actions .act-fullscreen {
  /* 全屏按钮原来用 --bg-card-sub（暗色下接近黑色），和旁边带色胶囊不一致；改为同款淡紫胶囊 */
  background: rgba(122, 108, 216, 0.16) !important;
  color: #5b4cc0 !important;
}

.home-actions .act-random {
  background: rgba(201, 128, 31, 0.16) !important;
  color: #985e00 !important;
}

.home-actions .act-exam {
  background: rgba(180, 85, 46, 0.16) !important;
  color: #a8451f !important;
}

.home-actions .act-list {
  background: rgba(244, 81, 30, 0.14) !important;
  color: var(--brand-text, #bc3e17) !important;
}

.home-actions .act-transfer {
  background: rgba(47, 127, 209, 0.14) !important;
  color: #286db4 !important;
}

.home-actions .act-test {
  background: rgba(122, 108, 216, 0.16) !important;
  color: #5b4cc0 !important;
}

.v-theme--dark .home-actions .act-upload { color: #ff6b6f !important; }
.v-theme--dark .home-actions .act-sync { color: #5ec38d !important; }
.v-theme--dark .home-actions .act-random { color: #e0a049 !important; }
.v-theme--dark .home-actions .act-exam { color: #e08a5f !important; }
.v-theme--dark .home-actions .act-fullscreen { background: rgba(122, 108, 216, 0.24) !important; color: #b3a7ff !important; }
.v-theme--dark .home-actions .act-list { color: #ff8a5c !important; }
.v-theme--dark .home-actions .act-transfer { color: #86bcf5 !important; }
</style>
