<!--
  计时器/秒表最小化后的角落浮标：只显示剩余时间或秒表读数，点击回到弹窗。
  位置来自设置（timeToolsBadge.badgeCorner）。
-->
<template>
  <transition name="badge-fade">
    <button
      v-if="badgeTarget"
      class="tools-badge"
      :class="`tools-badge--${badgeCorner}`"
      type="button"
      @click="restore"
    >
      <v-icon size="14">{{ badgeTarget.kind === 'timer' ? 'mdi-timer-outline' : 'mdi-timer-sand' }}</v-icon>
      <span class="tools-badge__value num">{{ label }}</span>
      <v-icon class="tools-badge__hint" size="12">
        {{ badgeCorner.endsWith('left') ? 'mdi-chevron-right' : 'mdi-chevron-left' }}
      </v-icon>
    </button>
  </transition>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { formatClock, timeTools, timerRemainingOf, stopwatchElapsedMs } from '@/lib/timeTools'
import { badgeCorner, badgeTarget } from '@/lib/timeToolsBadge'

const emit = defineEmits<{ restore: [] }>()

const label = computed(() => {
  const target = badgeTarget.value
  if (!target) return ''
  if (target.kind === 'stopwatch') return formatClock(stopwatchElapsedMs(), true)
  const remaining = timerRemainingOf(target.timer)
  return remaining <= 0 ? '时间到' : formatClock(remaining)
})

function restore(): void {
  emit('restore')
}

// 让 timeTools.now 参与依赖，读数随心跳刷新
void timeTools.now
</script>

<style scoped>
.tools-badge {
  position: fixed;
  z-index: 2400;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 12px;
  border-radius: 14px;
  border: 1px solid rgba(var(--v-theme-primary), 0.45);
  background: rgba(var(--v-theme-surface), 0.96);
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.32);
  cursor: pointer;
  backdrop-filter: blur(8px);
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease;
}

.tools-badge:hover {
  transform: translateY(-1px);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.36);
}

.tools-badge--top-left {
  top: 12px;
  left: 12px;
}

.tools-badge--top-right {
  top: 12px;
  right: 12px;
}

.tools-badge--bottom-left {
  /* 避开左下角的版本号角标 */
  bottom: 44px;
  left: 12px;
}

.tools-badge--bottom-right {
  /* 避开右下角的备案号角标 */
  bottom: 44px;
  right: 12px;
}

.tools-badge__value {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  font-size: 16px;
  line-height: 1;
  color: rgb(var(--v-theme-primary));
}

.tools-badge__hint {
  opacity: 0.6;
}

.badge-fade-enter-active,
.badge-fade-leave-active {
  transition: opacity 0.15s ease;
}

.badge-fade-enter-from,
.badge-fade-leave-to {
  opacity: 0;
}
</style>
