<!--
  秒表卡片（组件库功能卡）。

  同样是「快捷开启」：一键开始/暂停/清零，状态走 lib/timeTools，
  与时间卡片全屏里的秒表是同一份数据。
-->
<template>
  <v-card border class="tool-card is-clickable glow-track" elevation="2" rounded="xl" @click="openPage">
    <LiquidGlass />
    <v-card-title class="tool-head">
      <v-icon class="mr-2" color="primary" size="small">mdi-timer-sand</v-icon>
      <span class="tool-name">秒表</span>
    </v-card-title>

    <v-card-text class="tool-body">
      <div class="tool-value num" :class="{ 'is-running': running }">{{ text }}</div>

      <div class="tool-controls" @click.stop>
        <v-btn
          :color="running ? 'error' : 'primary'"
          :icon="running ? 'mdi-pause' : 'mdi-play'"
          size="x-large"
          variant="elevated"
          @click="toggle"
        />
        <v-btn :disabled="running" icon="mdi-restart" size="large" variant="tonal" @click="reset" />
      </div>
    </v-card-text>
  </v-card>

  <TimeCardFullscreen v-model="showPage" initial-mode="stopwatch" />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import TimeCardFullscreen from '@/components/TimeCardFullscreen.vue'
import { formatClock, pauseStopwatch, resetStopwatch, startStopwatch, stopwatchElapsedMs, timeTools } from '@/lib/timeTools'

const running = computed(() => timeTools.stopwatch.running)
const text = computed(() => formatClock(stopwatchElapsedMs(), true))

const showPage = ref(false)
function openPage(): void {
  showPage.value = true
}

function toggle(): void {
  if (running.value) pauseStopwatch()
  else startStopwatch()
}

function reset(): void {
  resetStopwatch()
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

.tool-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}
</style>
