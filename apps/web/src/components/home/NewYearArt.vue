<template>
  <svg class="year-art" :class="{ white, badge }" :viewBox="badge ? badgeBox : '-3 -2 158 58'" aria-hidden="true" focusable="false"
    fill="none" stroke-linecap="round" stroke-linejoin="round">
    <!-- 烟花和星芒 -->
    <g v-if="!badge || firework" transform="translate(23 25)" stroke-width="3.4">
      <template v-if="burst === 'rays'">
        <path v-for="i in 12" :key="i" :transform="`rotate(${30 * i})`" :stroke="i % 2 ? 'var(--gold)' : 'var(--red)'"
          :d="i % 2 ? 'M0 -7V-14' : 'M0 -10V-17 M0 -22v.2'" />
        <circle r="3" fill="var(--gold)" />
      </template>
      <template v-else-if="burst === 'flower'">
        <path v-for="i in 8" :key="i" :transform="`rotate(${45 * i})`" :stroke="i % 2 ? 'var(--red)' : 'var(--jade)'"
          d="M0 -7Q-7 -19 0 -19Q7 -19 0 -7" stroke-width="2.6" />
        <circle r="3.5" fill="var(--gold)" />
      </template>
      <template v-else>
        <path v-for="i in 6" :key="i" :transform="`rotate(${60 * i})`" :stroke="i % 2 ? 'var(--jade)' : 'var(--gold)'"
          d="M0 -9Q-2 -15 5 -21M9 -10l.2 -.2" />
        <path fill="var(--red)" d="M0 -7Q1 -1 7 0Q1 1 0 7Q-1 1 -7 0Q-1 -1 0 -7" />
      </template>
    </g>
    <!-- 手绘数字，避免依赖本机字体 -->
    <g v-if="!badge" stroke-width="4.2" transform="translate(45 17)">
      <template v-if="digits === 'round'">
        <path fill="var(--gold)" d="M5 -15Q6 -10 11 -9Q6 -8 5 -3Q4 -8 -1 -9Q4 -10 5 -15M47 24l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" />
        <path stroke="var(--red)" d="M0 6C0 -3 13 -2 12 6Q12 9 0 21H12 M34 6C34 -3 47 -2 46 6Q46 9 34 21H46" />
        <rect x="17" y="0" width="12" height="21" rx="6" stroke="var(--jade)" />
        <path stroke="var(--gold)" d="M51 0H64L54 21" />
      </template>
      <template v-else-if="digits === 'block'">
        <path stroke="var(--jade)" d="M0 0H12V10H0V21H12 M34 0H46V10H34V21H46" />
        <rect x="17" width="12" height="21" rx="2" stroke="var(--gold)" />
        <path stroke="var(--red)" d="M51 4V0H64L55 21M54 11H62" />
        <path stroke="var(--gold)" stroke-width="3" d="M14 -8H39M45 -8h1M10 29h1M17 29H42" />
      </template>
      <g v-else transform="translate(3 0) skewX(-12)">
        <path stroke="var(--gold)" d="M0 5C1 -3 13 -2 12 5S0 14 0 21H12M34 5C35 -3 47 -2 46 5S34 14 34 21H46" />
        <ellipse cx="23" cy="10.5" rx="6" ry="11" stroke="var(--red)" />
        <path stroke="var(--jade)" d="M51 0Q57 2 63 0Q54 10 54 21" />
        <path stroke="var(--red)" stroke-width="3" d="M8 31Q31 24 52 29M19 -7l-3 -4M25 -7v-6M31 -7l3 -4" />
      </g>
    </g>
    <g v-if="!badge || !firework" transform="translate(132 27)" stroke-width="3">
      <template v-if="lamb === 'ram'">
        <path stroke="var(--gold)" d="M-10 -13C-23 -15 -23 5 -14 2Q-10 0 -15 -4 M10 -13C23 -15 23 5 14 2Q10 0 15 -4" />
        <path stroke="var(--red)" d="M-11 0C-15 -5 -13 -11 -8 -12C-7 -20 6 -20 8 -12C15 -11 14 -3 11 0Q5 3 0 -1Q-6 3 -11 0ZM-11 1C-12 23 12 23 11 1" />
        <path stroke="var(--jade)" d="M-5 6v1M5 6v1M-1 11h2" />
      </template>
      <template v-else>
        <path stroke="var(--gold)" d="M-11 -5Q-21 -4 -19 4Q-14 5 -11 0 M11 -5Q21 -4 19 4Q14 5 11 0" />
        <path stroke="var(--jade)" d="M-11 -3V2C-11 16 11 16 11 2V-3M-11 -3C-17 -10 -10 -15 -6 -13C-4 -19 4 -19 6 -13C13 -15 16 -7 11 -3Q6 0 2 -4Q0 0 -4 -3Q-8 0 -11 -3Z" />
        <path stroke="var(--red)" stroke-width="2.5" :d="lamb === 'scarf' ? 'M-7 3q2 -4 4 0M3 3q2 -4 4 0M-1 6h2' : 'M-5 2v1M3 2l4 1M-2 6q2 3 4 0'" />
        <path v-if="lamb === 'scarf'" stroke="var(--red)" stroke-width="4" d="M-10 13Q0 18 10 13M5 15l5 5" />
        <path v-else fill="var(--red)" d="M0 16Q-12 6 -10 21L0 18Q12 25 10 12Z" />
      </template>
    </g>
  </svg>
</template>

<script setup lang="ts">
defineProps<{ white?: boolean; badge?: boolean }>()
// 挂载时分别抽一次，时钟刷新、输入或切换壁纸不改变造型。
function pick(...variants: string[]) {
  return variants[Math.floor(Math.random() * variants.length)]
}
const digits = pick('round', 'block', 'slant')
const burst = pick('rays', 'flower', 'swirl')
const lamb = pick('ram', 'scarf', 'bow')
const firework = Math.random() < 0.5
const badgeBox = firework ? '-3 -1 52 52' : '108 3 48 48'
</script>

<style scoped>
.year-art {
  --red: #fa5567;
  --gold: #f6a326;
  --jade: #20b7ab;
  width: 68px;
  height: auto;
  pointer-events: none;
  user-select: none;
}
.year-art.badge {
  width: 22px;
  vertical-align: middle;
  overflow: hidden;
}
.year-art.badge.year-pin {
  position: absolute;
  top: 2px;
  left: 4px;
  z-index: 2;
}
.white {
  --red: white;
  --gold: white;
  --jade: white;
  filter: drop-shadow(0 1px 2px #16254055);
}
</style>
