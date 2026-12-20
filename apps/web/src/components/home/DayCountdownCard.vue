<!--
  倒数日卡片（组件库功能卡）。

  有手动设定的倒数日时优先展示手动倒数日，没有时默认展示法定节假日。
  点击卡片可打开列表查看所有法定节假日 / 手动倒数日的剩余天数，并可添加、删除手动倒数日。
  手动倒数日只存本机 localSettings（不同步云端）。
-->
<template>
  <v-card
    :class="{ 'cursor-pointer': !disabled }"
    border
    class="day-countdown-card glow-track"
    rounded="xl"
    @click="openDialog"
  >
    <LiquidGlass />
    <v-card-text class="day-countdown-body">
      <div class="day-countdown-head">
        <v-icon color="primary" size="18">mdi-calendar-today</v-icon>
        <span class="day-countdown-title">倒数日</span>
      </div>

      <template v-if="cardItem">
        <div class="day-countdown-name">{{ cardItem.name }}</div>
        <div v-if="cardItem.ongoing" class="day-countdown-value num is-today">假期中</div>
        <div v-else-if="cardItem.days > 0" class="day-countdown-value num">
          {{ cardItem.days }}<span class="day-countdown-unit">天</span>
        </div>
        <div v-else-if="cardItem.days === 0" class="day-countdown-value num is-today">就是今天</div>
        <div v-else class="day-countdown-value num is-past">已过 {{ Math.abs(cardItem.days) }} 天</div>
        <div class="day-countdown-date">
          {{ formatDate(cardItem.date)
          }}<template v-if="cardItem.end && cardItem.end !== cardItem.date"> – {{ formatDate(cardItem.end) }}</template>
        </div>
        <div class="day-countdown-source">{{ cardSourceLabel }}</div>
      </template>
      <template v-else>
        <div class="day-countdown-empty">暂无倒数日</div>
      </template>
    </v-card-text>
  </v-card>

  <v-dialog v-model="dialogOpen" max-width="460" scrollable>
    <v-card>
      <v-card-title class="d-flex align-center py-3 px-4">
        <v-icon class="mr-2" color="primary">mdi-calendar-today</v-icon>
        <span>倒数日</span>
        <v-spacer />
        <v-btn icon="mdi-close" variant="text" @click="dialogOpen = false" />
      </v-card-title>

      <v-card-text class="pa-4">
        <div class="day-dialog-tabs mb-3">
          <v-btn
            :variant="tab === 'holiday' ? 'tonal' : 'text'"
            color="primary"
            size="small"
            @click="tab = 'holiday'"
          >
            法定节假日
          </v-btn>
          <v-btn
            :variant="tab === 'manual' ? 'tonal' : 'text'"
            color="primary"
            size="small"
            @click="tab = 'manual'"
          >
            我的倒数日{{ manualItems.length ? ' (' + manualItems.length + ')' : '' }}
          </v-btn>
        </div>

        <template v-if="tab === 'holiday'">
          <div v-if="holidays.length === 0" class="day-empty">暂无节假日数据</div>
          <div v-for="item in holidays" :key="item.id" class="day-row">
            <div class="day-row-main">
              <div class="day-row-name">{{ item.name }}</div>
              <div class="day-row-date">{{ holidayRange(item) }}</div>
            </div>
            <div class="day-row-days" :class="{ 'is-past': item.days < 0 && !item.ongoing }">
              {{ item.ongoing ? '假期中' : daysText(item.days) }}
            </div>
          </div>
        </template>

        <template v-else>
          <div class="day-add-form">
            <v-text-field
              v-model="newName"
              density="compact"
              hide-details
              placeholder="名称（如 期末考试）"
              variant="outlined"
              @keyup.enter="submitAdd"
            />
            <v-text-field v-model="newDate" density="compact" hide-details type="date" variant="outlined" />
            <v-btn :disabled="!canAdd" color="primary" variant="tonal" @click="submitAdd">
              <v-icon start>mdi-plus</v-icon>
              添加
            </v-btn>
          </div>
          <div v-if="manualItems.length === 0" class="day-empty">还没有手动设定的倒数日，添加一个吧</div>
          <div v-for="item in manualItems" :key="item.id" class="day-row">
            <div class="day-row-main">
              <div class="day-row-name">{{ item.name }}</div>
              <div class="day-row-date">{{ formatDate(item.date) }}</div>
            </div>
            <div class="day-row-days" :class="{ 'is-past': item.days < 0 }">{{ daysText(item.days) }}</div>
            <v-btn
              aria-label="删除倒数日"
              color="error"
              icon="mdi-delete-outline"
              size="small"
              variant="text"
              @click="removeManual(item.id)"
            />
          </div>
        </template>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import { serverNow, startTimeSync } from '@/lib/serverTime'
import {
  addManualCountdown,
  holidayItems,
  manualCountdownItems,
  pickCardItem,
  readManualCountdowns,
  removeManualCountdown,
  type CountdownItem,
  type ManualCountdown,
} from '@/lib/countdownDays'

const props = withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false })

const now = ref(new Date())
const dialogOpen = ref(false)
const tab = ref<'holiday' | 'manual'>('holiday')
const manualList = ref<ManualCountdown[]>([])
const newName = ref('')
const newDate = ref('')

const holidays = computed(() => holidayItems(now.value).filter((item) => item.ongoing || item.days >= 0))
const manualItems = computed(() => manualCountdownItems(manualList.value, now.value))
const cardItem = computed(() => pickCardItem(manualList.value, now.value))
const cardSourceLabel = computed(() => (manualList.value.length > 0 ? '我的倒数日' : '法定节假日'))
const canAdd = computed(() => newName.value.trim().length > 0 && newDate.value.length > 0)

let timer: number | undefined

function refresh(): void {
  now.value = serverNow()
  manualList.value = readManualCountdowns()
}

onMounted(() => {
  startTimeSync()
  refresh()
  timer = window.setInterval(() => {
    now.value = serverNow()
  }, 30000)
})

onBeforeUnmount(() => {
  if (timer) window.clearInterval(timer)
})

function openDialog(): void {
  if (props.disabled) return
  manualList.value = readManualCountdowns()
  tab.value = manualList.value.length > 0 ? 'manual' : 'holiday'
  newName.value = ''
  newDate.value = ''
  dialogOpen.value = true
}

function formatDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return `${y}年${m}月${d}日`
}

function holidayRange(item: CountdownItem): string {
  const start = formatDate(item.date)
  if (item.end && item.end !== item.date) return `${start} – ${formatDate(item.end)}`
  return start
}

function daysText(days: number): string {
  if (days > 0) return `还有 ${days} 天`
  if (days === 0) return '就是今天'
  return `已过 ${-days} 天`
}

function submitAdd(): void {
  if (!canAdd.value) return
  manualList.value = addManualCountdown(newName.value, newDate.value)
  newName.value = ''
  newDate.value = ''
}

function removeManual(id: string): void {
  manualList.value = removeManualCountdown(id)
}
</script>

<style scoped>
.day-countdown-card {
  container-type: inline-size;
  overflow: hidden;
}

.day-countdown-body {
  padding: 18px 20px !important;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.day-countdown-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.day-countdown-title {
  font-size: calc(var(--fs-sm) * var(--card-font-scale, 1));
  opacity: 0.7;
}

.day-countdown-name {
  margin-top: 4px;
  font-size: calc(var(--fs-sm) * var(--card-font-scale, 1));
  font-weight: 600;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.day-countdown-value {
  margin-top: 2px;
  font-size: calc(clamp(1.5rem, 13cqw, 2.8rem) * var(--card-font-scale, 1));
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
}

.day-countdown-value.is-today {
  font-size: calc(clamp(1.2rem, 10cqw, 2rem) * var(--card-font-scale, 1));
  color: rgb(var(--v-theme-primary));
}

.day-countdown-value.is-past {
  font-size: calc(clamp(1rem, 8cqw, 1.6rem) * var(--card-font-scale, 1));
  opacity: 0.65;
}

.day-countdown-unit {
  margin-left: 2px;
  font-size: 0.4em;
  font-weight: 500;
  opacity: 0.7;
}

.day-countdown-date {
  margin-top: 4px;
  font-size: calc(var(--fs-xs) * var(--card-font-scale, 1));
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}

.day-countdown-source {
  margin-top: 2px;
  font-size: calc(var(--fs-xs) * var(--card-font-scale, 1));
  opacity: 0.45;
}

.day-countdown-empty {
  margin-top: 10px;
  font-size: var(--fs-sm);
  opacity: 0.6;
}

.day-dialog-tabs {
  display: flex;
  gap: 4px;
}

.day-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 2px;
  border-bottom: 1px solid rgba(var(--v-border-color), 0.08);
}

.day-row:last-child {
  border-bottom: none;
}

.day-row-main {
  min-width: 0;
  flex: 1;
}

.day-row-name {
  font-size: var(--fs-sm);
  font-weight: 600;
}

.day-row-date {
  margin-top: 2px;
  font-size: var(--fs-xs);
  opacity: 0.55;
  font-variant-numeric: tabular-nums;
}

.day-row-days {
  flex-shrink: 0;
  font-size: var(--fs-sm);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: rgb(var(--v-theme-primary));
}

.day-row-days.is-past {
  opacity: 0.45;
  color: inherit;
}

.day-add-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 150px auto;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
}

.day-empty {
  padding: 14px 0;
  text-align: center;
  font-size: var(--fs-sm);
  opacity: 0.55;
}

@media (max-width: 520px) {
  .day-add-form {
    grid-template-columns: 1fr;
  }
}
</style>
