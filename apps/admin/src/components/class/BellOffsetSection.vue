<template>
  <div class="bell-block">
    <div class="bell-row">
      <v-icon class="bell-icon" icon="mdi-clock-outline" size="26" />
      <div class="bell-text">
        <div class="bell-title">时间偏移</div>
        <div class="bell-sub">
          设定课程时间与实际时间的偏移值。增大偏移以抵消铃声提前，减小偏移以抵消铃声滞后。
        </div>
        <div class="bell-sub">当前：{{ describeBellOffset(offset) }}</div>
      </div>
      <div class="d-flex align-center bell-control">
        <v-number-input
          class="bell-number"
          :model-value="offset"
          :min="BELL_OFFSET_MIN"
          :max="BELL_OFFSET_MAX"
          :step="0.05"
          :precision="2"
          density="compact"
          hide-details
          variant="outlined"
          @update:model-value="(v: number | null) => emit('update:offset', v === null ? 0 : v)"
        />
        <span class="bell-unit">秒</span>
        <v-btn
          class="bell-collapse"
          density="comfortable"
          :icon="collapsed ? 'mdi-chevron-down' : 'mdi-chevron-up'"
          size="small"
          variant="text"
          @click="collapsed = !collapsed"
        />
      </div>
    </div>

    <template v-if="!collapsed">
      <v-divider />

      <div class="bell-row">
        <v-icon class="bell-icon" icon="mdi-clock-star-four-points-outline" size="26" />
        <div class="bell-text">
          <div class="bell-title">自动时间偏移</div>
          <div class="bell-sub">若启用，每天自动以设定的增量值调整时间偏移量。</div>
          <div v-if="autoEnabled && autoStep" class="bell-sub">
            明天起偏移将变为：{{ describeBellOffset(offset + autoStep) }}
            <span v-if="appliedAt">（上次累加：{{ appliedAt }}）</span>
          </div>
        </div>
        <div class="d-flex align-center bell-control">
          <v-number-input
            class="bell-number"
            :model-value="autoStep"
            :disabled="!autoEnabled"
            :min="BELL_AUTO_STEP_MIN"
            :max="BELL_AUTO_STEP_MAX"
            :step="0.05"
            :precision="2"
              density="compact"
            hide-details
            variant="outlined"
            @update:model-value="(v: number | null) => emit('update:autoStep', v === null ? 0 : v)"
          />
          <span class="bell-unit">秒</span>
          <v-switch
            class="bell-switch"
            color="primary"
            density="compact"
            hide-details
            inset
            :label="autoEnabled ? '开' : '关'"
            :model-value="autoEnabled"
            @update:model-value="(v: unknown) => emit('update:autoEnabled', v === true)"
          />
        </div>
      </div>

      <v-divider />
    </template>

    <div v-if="!collapsed" class="bell-group-title">对齐铃声</div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import {
  BELL_AUTO_STEP_MAX,
  BELL_AUTO_STEP_MIN,
  BELL_OFFSET_MAX,
  BELL_OFFSET_MIN,
  describeBellOffset,
} from '@/lib/bellOffset'

/**
 * 课铃时间偏移设置：时间偏移（支持两位小数）+ 自动时间偏移（每天按增量累加）。
 * 后台「作息安排」与班级详情里的作息页共用这一块。
 */
defineProps<{
  /** 时间偏移（秒，正数提前 / 负数延后） */
  offset: number
  /** 是否启用自动时间偏移 */
  autoEnabled: boolean
  /** 每日自动累加的增量（秒） */
  autoStep: number
  /** 上一次自动累加的日期（YYYY-MM-DD） */
  appliedAt: string
}>()

const emit = defineEmits<{
  (e: 'update:offset', value: number): void
  (e: 'update:autoEnabled', value: boolean): void
  (e: 'update:autoStep', value: number): void
}>()

const collapsed = ref(false)
</script>

<style scoped>
.bell-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 4px;
}
.bell-icon {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.78);
}
.bell-text {
  flex: 1 1 auto;
  min-width: 0;
  line-height: 1.5;
}
.bell-title {
  font-size: 15px;
  font-weight: 500;
  letter-spacing: 0.01em;
}
.bell-sub {
  margin-top: 2px;
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 13px;
  line-height: 1.5;
}
.bell-control {
  flex: 0 0 auto;
  gap: 8px;
}
.bell-number {
  width: 186px;
}
/* 原型里是「上箭头在前、下箭头在后」，Vuetify 默认相反，这里翻转控制节点顺序 */
.bell-number :deep(.v-number-input__control) {
  flex-direction: row-reverse;
}
.bell-number :deep(input) {
  padding-inline-start: 12px;
  padding-inline-end: 4px;
  font-size: 16px;
  letter-spacing: 0.02em;
}
.bell-unit {
  color: rgba(var(--v-theme-on-surface), 0.85);
  font-size: 14px;
  white-space: nowrap;
}
.bell-switch {
  flex: 0 0 auto;
  margin-inline-start: 4px;
}
.bell-group-title {
  padding: 16px 4px 8px;
  font-size: 15px;
  font-weight: 500;
}
@media (max-width: 700px) {
  .bell-row {
    flex-wrap: wrap;
  }
  .bell-text {
    flex: 1 1 calc(100% - 40px);
    order: 1;
  }
  .bell-icon {
    order: 0;
  }
  .bell-control {
    order: 2;
    width: 100%;
    padding-left: 40px;
  }
  .bell-number {
    width: auto;
    flex: 1 1 auto;
  }
}
</style>
