<!--
  时间卡片右半部分的组件轮换设置。

  可选组件固定为放学倒计时 / 倒数日 / 实时天气；每个组件独立设置停留秒数。
  配置以 JSON 存在 timeCard.rotate 设置项中，随班级设置同步。
-->
<template>
  <settings-card
    :data-setting-key="TIME_CARD_ROTATE_KEY"
    icon="mdi-rotate-3d-variant"
    subtitle="时间卡片右半部分按顺序轮流展示所选组件，每个组件的停留时间可单独调整"
    title="时间卡片右侧轮换"
  >
    <v-list>
      <template v-for="(option, index) in TIME_CARD_ROTATE_OPTIONS" :key="option.key">
        <v-list-item class="flex-column align-start py-3">
          <div class="d-flex align-center w-100">
            <v-icon class="mr-3" :icon="option.icon" />
            <div class="flex-grow-1">
              <div class="font-weight-medium">{{ option.title }}</div>
              <div class="text-caption text-medium-emphasis">{{ option.desc }}</div>
            </div>
            <v-switch
              :aria-label="'启用' + option.title"
              color="primary"
              density="comfortable"
              hide-details
              inset
              :model-value="config.items.includes(option.key)"
              @update:model-value="(value) => toggle(option.key, Boolean(value))"
            />
          </div>
          <div class="rotation-duration">
            <span class="text-caption text-medium-emphasis">停留时间</span>
            <v-text-field
              :aria-label="option.title + '停留秒数'"
              class="mx-2"
              density="compact"
              :disabled="!config.items.includes(option.key)"
              hide-details
              :max="TIME_CARD_ROTATE_MAX_SECONDS"
              :min="TIME_CARD_ROTATE_MIN_SECONDS"
              :model-value="drafts[option.key]"
              style="width: 96px"
              suffix="秒"
              type="number"
              variant="outlined"
              @blur="commitSeconds(option.key)"
              @keydown.enter="commitSeconds(option.key)"
              @update:model-value="(value) => (drafts[option.key] = String(value ?? ''))"
            />
            <span class="text-caption text-medium-emphasis">（{{ TIME_CARD_ROTATE_MIN_SECONDS }}–{{ TIME_CARD_ROTATE_MAX_SECONDS }} 秒）</span>
          </div>
        </v-list-item>
        <v-divider v-if="index < TIME_CARD_ROTATE_OPTIONS.length - 1" class="my-1" />
      </template>
    </v-list>

    <p class="text-caption text-medium-emphasis mt-2 mb-0">{{ hint }}</p>

    <template #actions>
      <v-btn prepend-icon="mdi-restore" variant="text" @click="restoreDefault">恢复默认</v-btn>
    </template>
  </settings-card>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import SettingsCard from '@/components/settings/SettingsCard.vue'
import {
  DEFAULT_TIME_CARD_ROTATION,
  normalizeTimeCardRotation,
  TIME_CARD_ROTATE_KEY,
  TIME_CARD_ROTATE_MAX_SECONDS,
  TIME_CARD_ROTATE_MIN_SECONDS,
  TIME_CARD_ROTATE_OPTIONS,
  type TimeCardRotateKey,
  type TimeCardRotationConfig,
} from '@/lib/timeCardRotation'

const props = defineProps<{
  model: Record<string, unknown>
}>()

const emit = defineEmits<{
  (e: 'update', key: string, value: unknown): void
}>()

const config = computed(() => normalizeTimeCardRotation(props.model[TIME_CARD_ROTATE_KEY]))

const drafts = reactive<Record<TimeCardRotateKey, string>>({
  school: '15',
  countdown: '15',
  weather: '15',
})

watch(
  config,
  (value) => {
    for (const option of TIME_CARD_ROTATE_OPTIONS) drafts[option.key] = String(value.seconds[option.key])
  },
  { deep: true, immediate: true },
)

const selectedCount = computed(() => config.value.items.length)
const hint = computed(() => {
  if (selectedCount.value === 0) return '未选择组件：时间卡片右侧只显示正在运行的计时 / 秒表角标。'
  if (selectedCount.value === 1) return '只开启一个组件时不会轮换，会一直显示所选组件。'
  return '按 放学倒计时 → 倒数日 → 实时天气 的顺序循环，每个组件按各自的停留时间切换。'
})

function toggle(key: TimeCardRotateKey, enabled: boolean): void {
  const current = config.value
  const items = TIME_CARD_ROTATE_OPTIONS.map((option) => option.key).filter((item) =>
    item === key ? enabled : current.items.includes(item),
  )
  emit('update', TIME_CARD_ROTATE_KEY, { ...current, items })
}

function commitSeconds(key: TimeCardRotateKey): void {
  const current = config.value
  const number = Number(drafts[key])
  const seconds = Number.isFinite(number) && number > 0 ? number : current.seconds[key]
  const clamped = Math.min(
    TIME_CARD_ROTATE_MAX_SECONDS,
    Math.max(TIME_CARD_ROTATE_MIN_SECONDS, Math.round(seconds)),
  )
  drafts[key] = String(clamped)
  if (clamped === current.seconds[key]) return
  emit('update', TIME_CARD_ROTATE_KEY, {
    ...current,
    seconds: { ...current.seconds, [key]: clamped },
  } satisfies TimeCardRotationConfig)
}

function restoreDefault(): void {
  emit('update', TIME_CARD_ROTATE_KEY, {
    items: [...DEFAULT_TIME_CARD_ROTATION.items],
    seconds: { ...DEFAULT_TIME_CARD_ROTATION.seconds },
  })
}
</script>

<style scoped>
.rotation-duration {
  display: flex;
  align-items: center;
  width: 100%;
  margin-top: 6px;
  padding-left: 36px;
}
</style>
