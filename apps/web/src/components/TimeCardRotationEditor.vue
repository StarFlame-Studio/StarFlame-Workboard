<template>
  <div
    class="rotation-editor"
    :class="{ 'is-compact': compact, 'is-horizontal': horizontal }"
    @click.stop
  >
    <div class="rotation-editor-head">
      <span class="rotation-editor-title">
        <v-icon size="14" icon="mdi-rotate-3d-variant" />
        {{ heading }}
      </span>
      <v-menu location="bottom end">
        <template #activator="{ props: menuProps }">
          <v-btn
            v-bind="menuProps"
            class="rotation-add"
            prepend-icon="mdi-plus"
            rounded="lg"
            size="small"
            variant="tonal"
          >
            添加
          </v-btn>
        </template>
        <v-list density="compact">
          <v-list-item
            v-for="option in TIME_CARD_ROTATE_OPTIONS"
            :key="option.key"
            :disabled="isDisabled(option.key)"
            @click="addSlot(option.key)"
          >
            <template #prepend>
              <v-icon :icon="option.icon" size="18" />
            </template>
            <v-list-item-title>{{ option.title }}</v-list-item-title>
            <v-list-item-subtitle v-if="!compact">
              {{ isDisabled(option.key) ? '已作为独立卡片显示，不参与右侧轮换' : option.desc }}
            </v-list-item-subtitle>
          </v-list-item>
        </v-list>
      </v-menu>
    </div>

    <div class="rotation-list">
      <div
        v-for="(slot, index) in draft.items"
        :key="slot.id"
        class="rotation-slot"
        :class="{ 'is-disabled': disabledTypes.includes(slot.type) }"
      >
        <span class="rotation-slot-index">{{ index + 1 }}</span>
        <v-icon class="rotation-slot-icon" :icon="optionOf(slot.type).icon" size="15" />
        <span class="rotation-slot-label">{{ optionOf(slot.type).title }}</span>
        <span v-if="disabledTypes.includes(slot.type)" class="rotation-slot-note">不显示</span>
        <button
          class="rotation-slot-btn"
          :disabled="index === 0"
          title="上移"
          type="button"
          @click="moveSlot(index, -1)"
        >
          <v-icon size="14">mdi-chevron-up</v-icon>
        </button>
        <button
          class="rotation-slot-btn"
          :disabled="index === draft.items.length - 1"
          title="下移"
          type="button"
          @click="moveSlot(index, 1)"
        >
          <v-icon size="14">mdi-chevron-down</v-icon>
        </button>
        <button class="rotation-slot-btn is-danger" title="移除" type="button" @click="removeSlot(slot.id)">
          <v-icon size="14">mdi-close</v-icon>
        </button>
      </div>
      <div v-if="!draft.items.length" class="rotation-empty-hint">还没有组件，点右上角「添加」</div>
    </div>

    <label class="rotation-interval">
      <span class="rotation-interval-label">轮换时间</span>
      <input
        v-model="intervalText"
        aria-label="组件轮换时间（秒）"
        class="rotation-interval-input"
        inputmode="numeric"
        :max="TIME_CARD_ROTATE_MAX_SECONDS"
        :min="TIME_CARD_ROTATE_MIN_SECONDS"
        type="number"
        @blur="commitInterval"
        @keydown.enter.prevent="onIntervalEnter"
        @wheel.prevent
      />
      <span class="rotation-interval-unit">秒</span>
    </label>

    <div class="rotation-editor-hint">
      <template v-if="!draft.items.length">未添加组件时，时间卡片右侧保持空白</template>
      <template v-else-if="draft.items.length === 1">只添加一个组件时不会轮换，会一直显示</template>
      <template v-else>按列表顺序轮换；「空」会按轮换时间留空一次，可重复添加同一组件</template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  cloneTimeCardRotation,
  createTimeCardRotationItem,
  normalizeTimeCardRotation,
  TIME_CARD_ROTATE_MAX_SECONDS,
  TIME_CARD_ROTATE_MIN_SECONDS,
  TIME_CARD_ROTATE_OPTIONS,
  type TimeCardRotateKey,
  type TimeCardRotationConfig,
} from '@/lib/timeCardRotation'

const props = withDefaults(
  defineProps<{
    modelValue: TimeCardRotationConfig
    /** 嵌在时间卡片编辑区里时使用紧凑样式 */
    compact?: boolean
    /** 横向展开（时间卡片内编辑器位于时间下方时使用） */
    horizontal?: boolean
    /** 编辑器标题，默认用于设置页的「右侧轮换组件」 */
    heading?: string
    /** 当前不参与右侧展示的组件类型（例如放学倒计时已单独成卡） */
    disabledTypes?: TimeCardRotateKey[]
  }>(),
  { compact: false, horizontal: false, heading: '右侧轮换组件', disabledTypes: () => [] },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: TimeCardRotationConfig): void
}>()

const draft = ref<TimeCardRotationConfig>(cloneTimeCardRotation(normalizeTimeCardRotation(props.modelValue)))
const intervalText = ref(String(draft.value.interval))

watch(
  () => props.modelValue,
  (value) => {
    const normalized = normalizeTimeCardRotation(value)
    draft.value = cloneTimeCardRotation(normalized)
    intervalText.value = String(normalized.interval)
  },
  { deep: true },
)

function optionOf(type: TimeCardRotateKey) {
  return TIME_CARD_ROTATE_OPTIONS.find((option) => option.key === type) ?? TIME_CARD_ROTATE_OPTIONS[0]!
}

function isDisabled(type: TimeCardRotateKey): boolean {
  return props.disabledTypes.includes(type)
}

function emitDraft(): void {
  emit('update:modelValue', cloneTimeCardRotation(draft.value))
}

function addSlot(type: TimeCardRotateKey): void {
  if (isDisabled(type)) return
  draft.value.items.push(createTimeCardRotationItem(type))
  emitDraft()
}

function removeSlot(id: string): void {
  draft.value.items = draft.value.items.filter((item) => item.id !== id)
  emitDraft()
}

function moveSlot(index: number, direction: -1 | 1): void {
  const target = index + direction
  if (target < 0 || target >= draft.value.items.length) return
  const items = [...draft.value.items]
  const current = items[index]
  const other = items[target]
  if (!current || !other) return
  items[index] = other
  items[target] = current
  draft.value.items = items
  emitDraft()
}

function commitInterval(): void {
  const parsed = Number(intervalText.value)
  const next =
    Number.isFinite(parsed) && parsed > 0
      ? Math.min(
          TIME_CARD_ROTATE_MAX_SECONDS,
          Math.max(TIME_CARD_ROTATE_MIN_SECONDS, Math.round(parsed)),
        )
      : draft.value.interval
  intervalText.value = String(next)
  if (next === draft.value.interval) return
  draft.value.interval = next
  emitDraft()
}

function onIntervalEnter(event: KeyboardEvent): void {
  const target = event.target
  if (target instanceof HTMLInputElement) target.blur()
}
</script>

<style scoped>
.rotation-editor {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  text-align: left;
  color: inherit;
}

.rotation-editor.is-compact {
  gap: 6px;
  font-size: 12px;
}

.rotation-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rotation-editor-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.rotation-editor.is-compact .rotation-editor-title {
  font-size: 11px;
  opacity: 0.8;
}

.rotation-add {
  min-height: 28px !important;
  padding-inline: 10px !important;
  font-size: 12px !important;
}

.rotation-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 150px;
  overflow-y: auto;
}

.rotation-slot {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 2px 4px 2px 8px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 10px;
}

.rotation-slot.is-disabled {
  opacity: 0.55;
}

.rotation-slot-index {
  width: 13px;
  font-size: 11px;
  opacity: 0.5;
  font-variant-numeric: tabular-nums;
}

.rotation-slot-icon {
  flex: 0 0 auto;
}

.rotation-slot-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rotation-slot-note {
  flex: 0 0 auto;
  font-size: 10px;
  opacity: 0.7;
}

.rotation-slot-btn {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.rotation-slot-btn:hover:not(:disabled) {
  background: rgba(var(--v-theme-on-surface), 0.1);
}

.rotation-slot-btn:disabled {
  opacity: 0.25;
  cursor: default;
}

.rotation-slot-btn.is-danger:hover {
  color: rgb(var(--v-theme-error));
}

.rotation-empty-hint {
  padding: 8px 2px;
  font-size: 12px;
  opacity: 0.65;
}

.rotation-interval {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  font-size: 12px;
}

.rotation-interval-label {
  flex: 1 1 auto;
  white-space: nowrap;
}

.rotation-interval-input {
  width: 62px;
  height: 30px;
  padding: 0 6px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.22);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: center;
  font-variant-numeric: tabular-nums;
  outline: none;
}

.rotation-interval-input:focus {
  border-color: rgb(var(--v-theme-primary));
}

.rotation-interval-unit {
  opacity: 0.7;
}

.rotation-editor-hint {
  font-size: 11px;
  line-height: 1.4;
  opacity: 0.65;
}

.rotation-editor.is-compact .rotation-list {
  max-height: 124px;
}

.rotation-editor.is-compact .rotation-interval-input {
  height: 28px;
}

.rotation-editor.is-horizontal {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}

.rotation-editor.is-horizontal .rotation-editor-head {
  flex: 0 0 auto;
  order: 1;
}

.rotation-editor.is-horizontal .rotation-interval {
  flex: 0 0 auto;
  order: 2;
  width: auto;
  margin-left: auto;
}

.rotation-editor.is-horizontal .rotation-list {
  flex: 1 0 100%;
  flex-direction: row;
  flex-wrap: wrap;
  align-content: center;
  order: 3;
  max-height: none;
  overflow: visible;
}

.rotation-editor.is-horizontal .rotation-slot {
  flex: 1 1 150px;
  min-width: 0;
  max-width: 100%;
  gap: 2px;
  padding: 2px 3px 2px 6px;
}

.rotation-editor.is-horizontal .rotation-slot-index,
.rotation-editor.is-horizontal .rotation-slot-icon {
  display: none;
}

.rotation-editor.is-horizontal .rotation-editor-hint {
  flex: 1 0 100%;
  order: 4;
}
</style>
