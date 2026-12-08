<!--
  放学倒计时卡片（组件库功能卡）。

  编辑模式把「放学倒计时」单独放成一张卡片后，时间卡片会隐藏自己的倒计时板块
  （TimeCard 的 hideCountdown），这里用同一份 lib/schoolCountdown 算，
  所以两个位置永远显示同一个时间。
-->
<template>
  <v-card border class="countdown-card glow-track" elevation="2" rounded="xl">
    <LiquidGlass />
    <v-card-text class="countdown-body">
      <template v-if="school.enabled">
        <div class="countdown-label">{{ school.label }}</div>
        <div class="countdown-value num" :class="school.color">{{ school.countdown }}</div>

        <v-progress-linear class="mt-3" :color="school.color" height="8" :model-value="school.percent" rounded />
        <div class="countdown-meta mt-1">
          <span>{{ school.startText }}</span>
          <span class="font-weight-bold">{{ school.percent }}%</span>
          <span>{{ school.endText }}</span>
        </div>
        <div v-if="school.bellHint" class="countdown-bell">
          <v-icon size="14">mdi-bell-ring</v-icon>
          <span>课铃{{ school.bellHint }}</span>
        </div>
      </template>

      <template v-else>
        <v-icon color="grey" size="34">mdi-calendar-remove-outline</v-icon>
        <div class="text-body-2 text-medium-emphasis mt-2">今天不上学</div>
      </template>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import { serverNow, startTimeSync } from '@/lib/serverTime'
import type { BellOffsetConfig } from '@/lib/bellOffset'
import { useSchoolCountdown, type WeeklySchedule } from '@/lib/schoolCountdown'

const props = withDefaults(
  defineProps<{ weekly?: WeeklySchedule; bell?: BellOffsetConfig }>(),
  { weekly: () => ({}), bell: () => ({ seconds: 0 }) },
)

const now = ref(new Date())
const school = useSchoolCountdown(
  now,
  computed(() => props.weekly),
  computed(() => props.bell),
)

let timer: number | undefined

onMounted(() => {
  startTimeSync()
  now.value = serverNow()
  timer = window.setInterval(() => {
    now.value = serverNow()
  }, 1000)
})

onBeforeUnmount(() => {
  if (timer) window.clearInterval(timer)
})
</script>

<style scoped>
.countdown-card {
  container-type: inline-size;
  overflow: hidden;
}

.countdown-body {
  padding: 18px 20px !important;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.countdown-label {
  font-size: calc(var(--fs-sm) * var(--card-font-scale, 1));
  opacity: 0.65;
}

.countdown-value {
  font-size: calc(clamp(1.6rem, 13cqw, 3rem) * var(--card-font-scale, 1));
  font-weight: 700;
  line-height: 1.2;
  margin-top: 2px;
  white-space: nowrap;
}

.countdown-meta {
  display: flex;
  justify-content: space-between;
  width: 100%;
  font-size: calc(var(--fs-xs) * var(--card-font-scale, 1));
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}

.countdown-meta span {
  white-space: nowrap;
}

.countdown-bell {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
  font-size: var(--fs-xs);
  color: rgba(var(--v-theme-warning), 0.9);
}
</style>
