<!--
  时间卡片右半部分的组件轮换设置。

  可选组件固定为 空 / 放学倒计时 / 天气 / 倒数日；可添加多个槽位、重复添加，
  并统一设置轮换时间。配置以 JSON 存在 timeCard.rotate 设置项中，随班级设置同步。
-->
<template>
  <settings-card
    :data-setting-key="TIME_CARD_ROTATE_KEY"
    icon="mdi-rotate-3d-variant"
    subtitle="添加多个组件按顺序轮换，也可以留空一段时间；编辑模式下还能直接改时间卡片右侧"
    title="时间卡片右侧轮换"
  >
    <time-card-rotation-editor :model-value="config" @update:model-value="onUpdate" />

    <template #actions>
      <v-btn prepend-icon="mdi-restore" variant="text" @click="restoreDefault">恢复默认</v-btn>
    </template>
  </settings-card>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SettingsCard from '@/components/settings/SettingsCard.vue'
import TimeCardRotationEditor from '@/components/TimeCardRotationEditor.vue'
import {
  cloneTimeCardRotation,
  DEFAULT_TIME_CARD_ROTATION,
  normalizeTimeCardRotation,
  TIME_CARD_ROTATE_KEY,
  type TimeCardRotationConfig,
} from '@/lib/timeCardRotation'

const props = defineProps<{
  model: Record<string, unknown>
}>()

const emit = defineEmits<{
  (e: 'update', key: string, value: unknown): void
}>()

const config = computed(() => normalizeTimeCardRotation(props.model[TIME_CARD_ROTATE_KEY]))

function onUpdate(value: TimeCardRotationConfig): void {
  emit('update', TIME_CARD_ROTATE_KEY, cloneTimeCardRotation(value))
}

function restoreDefault(): void {
  emit('update', TIME_CARD_ROTATE_KEY, cloneTimeCardRotation(DEFAULT_TIME_CARD_ROTATION))
}
</script>
