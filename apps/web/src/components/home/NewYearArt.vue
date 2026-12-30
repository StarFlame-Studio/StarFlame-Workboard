<template>
  <svg class="year-art" :class="{ white, badge }" :viewBox="badge ? motif : '0 0 152 54'" aria-hidden="true" focusable="false"
    fill="none" stroke-linecap="round" stroke-linejoin="round">
    <!-- 烟花和星芒 -->
    <g transform="translate(23 25)" stroke-width="3.4">
      <path v-for="i in 12" :key="i" :transform="`rotate(${30 * i})`" :stroke="i % 2 ? 'var(--gold)' : 'var(--red)'"
        :d="i % 2 ? 'M0 -7V-14' : 'M0 -10V-17 M0 -22v.2'" />
      <circle r="3" fill="var(--gold)" />
    </g>
    <path fill="var(--gold)" d="M49 1q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8M92 38q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7" />
    <!-- 手绘数字，避免依赖本机字体 -->
    <g stroke-width="5" transform="translate(43 18)">
      <path stroke="var(--red)" d="M0 6C0 -3 13 -2 12 6Q12 9 0 21H12 M34 6C34 -3 47 -2 46 6Q46 9 34 21H46" />
      <rect x="17" y="0" width="12" height="21" rx="6" stroke="var(--jade)" />
      <path stroke="var(--gold)" d="M51 0H64L54 21" />
    </g>
    <!-- 卷角小羊 -->
    <g transform="translate(131 27)" stroke-width="3.2">
      <path stroke="var(--gold)" d="M-10 -13C-23 -15 -23 5 -14 2Q-10 0 -15 -4 M10 -13C23 -15 23 5 14 2Q10 0 15 -4" />
      <path stroke="var(--red)" d="M-11 0C-15 -5 -13 -11 -8 -12C-7 -20 6 -20 8 -12C15 -11 14 -3 11 0Q5 3 0 -1Q-6 3 -11 0ZM-11 1C-12 23 12 23 11 1" />
      <path stroke="var(--jade)" d="M-5 6v1M5 6v1M-1 11h2" />
    </g>
  </svg>
</template>

<script setup lang="ts">
defineProps<{ white?: boolean; badge?: boolean }>()
const motif = Math.random() < 0.5 ? '0 2 46 46' : '110 6 42 42'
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
