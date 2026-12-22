<!--
  计时器卡片（组件库功能卡）。

  只做「快捷开启」：卡片上直接给几个常用时长和一个开始/暂停按钮，
  不用进全屏就能起一个倒计时。状态读写 lib/timeTools —— 与时间卡片全屏里的
  倒计时是同一份数据，所以这里开起的计时，页面上所有地方都能看到角标。
-->
<template>
  <v-card border class="tool-card is-clickable glow-track" elevation="2" rounded="xl" @click="openPage">
    <LiquidGlass />
    <v-card-title class="tool-head">
      <v-icon class="mr-2" color="primary" size="small">mdi-timer-outline</v-icon>
      <span class="tool-name">计时器</span>
      <v-spacer />
      <v-chip v-if="finished" color="error" size="x-small" variant="tonal">时间到</v-chip>
    </v-card-title>

    <v-card-text class="tool-body">
      <div class="tool-value num" :class="{ 'is-done': finished, 'is-running': running }">{{ text }}</div>

      <div v-if="!running" class="tool-presets" @click.stop>
        <v-btn
          v-for="preset in presets"
          :key="preset.seconds"
          size="small"
          variant="tonal"
          :title="'立即开始 ' + preset.label + ' 倒计时'"
          @click="applyPreset(preset.seconds)"
        >
          {{ preset.label }}
        </v-btn>
      </div>

      <div class="tool-controls" @click.stop>
        <v-btn
          :color="running ? 'error' : 'primary'"
          :prepend-icon="running ? 'mdi-pause' : 'mdi-play'"
          :disabled="!canStart"
          size="large"
          variant="elevated"
          @click="toggle"
        >
          {{ startLabel }}
        </v-btn>
        <v-btn :disabled="!canReset" icon="mdi-restart" size="large" variant="tonal" @click="reset" />
      </div>
    </v-card-text>
  </v-card>

  <TimeCardFullscreen v-model="showPage" initial-mode="timer" />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import TimeCardFullscreen from '@/components/TimeCardFullscreen.vue'
import {
  formatClock,
  pauseTimer,
  resetTimer,
  startTimer,
  timeTools,
  timerRemainingMs,
} from '@/lib/timeTools'

const props = defineProps<{ fontScale?: number }>()

const running = computed(() => timeTools.timer.running)
const armed = computed(() => timeTools.timer.armed)
const finished = computed(() => timeTools.timer.finishedAt !== null)
const text = computed(() => formatClock(timerRemainingMs()))
const canStart = computed(() => running.value || timeTools.timer.durationMs > 0)
const canReset = computed(() => timeTools.timer.durationMs > 0 || running.value || armed.value)
const startLabel = computed(() => {
  if (running.value) return '暂停'
  if (finished.value) return '重新开始'
  return armed.value ? '继续' : '开始'
})

const showPage = ref(false)
function openPage(): void {
  showPage.value = true
}

const presets = [
  { label: '1 分钟', seconds: 60 },
  { label: '3 分钟', seconds: 180 },
  { label: '10 分钟', seconds: 600 },
  { label: '15 分钟', seconds: 900 },
  { label: '30 分钟', seconds: 1800 },
]

function applyPreset(seconds: number): void {
  // 快捷预设点一下就直接开始，不再需要先选中再点「开始」
  startTimer(seconds * 1000)
}

function toggle(): void {
  if (running.value) {
    pauseTimer()
    return
  }
  // 快捷卡片的「开始」必须自己上膛：重置后 armed=false，
  // 直接调无参 startTimer() 会被 lib 里的未上膛判断挡掉，表现为点了没反应。
  const timer = timeTools.timer
  if (timer.durationMs <= 0) return
  if (!timer.armed || timer.remainingMs <= 0) startTimer(timer.durationMs)
  else startTimer()
}

function reset(): void {
  resetTimer(timeTools.timer.durationMs)
}
</script>

<style scoped>
.tool-card {
  container-type: inline-size;
  overflow: hidden;
}

.tool-card.is-clickable {
  cursor: pointer;
}

.tool-head {
  padding: 12px 16px 0 !important;
  font-size: var(--fs-lg);
  font-weight: 700;
}

.tool-name {
  white-space: nowrap;
}

.tool-body {
  padding: 4px 16px 16px !important;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.tool-value {
  font-size: calc(clamp(2rem, 16cqw, var(--fs-hero)) * var(--card-font-scale, 1));
  font-weight: 700;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tool-value.is-running {
  color: rgb(var(--v-theme-primary));
}

.tool-value.is-done {
  color: rgb(var(--v-theme-error));
}

.tool-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tool-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}
</style>
