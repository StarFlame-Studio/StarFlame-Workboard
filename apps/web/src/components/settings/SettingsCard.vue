<template>
  <v-card :border="border" class="settings-card" elevation="0">
    <v-card-item>
      <template #prepend>
        <span class="settings-card-icon"><v-icon :icon="icon" size="21" /></span>
      </template>
      <v-card-title tag="h2" class="settings-card-title">{{ title }}</v-card-title>
      <v-card-subtitle v-if="subtitle">{{ subtitle }}</v-card-subtitle>
      <template v-if="decorated && localSettings['theme.app'] === 'new-year-2027'" #append>
        <NewYearArt badge />
      </template>
    </v-card-item>

    <v-card-text>
      <v-progress-linear v-if="loading" class="mb-4" color="primary" indeterminate />
      <slot />
    </v-card-text>

    <v-card-actions v-if="$slots.actions" class="pa-4">
      <slot name="actions" />
    </v-card-actions>
  </v-card>
</template>

<script setup lang="ts">
import NewYearArt from '@/components/home/NewYearArt.vue'
import { localSettings } from '@/lib/localSettings'

const decorated = Math.random() < 1 / 3
withDefaults(
  defineProps<{
    title: string
    icon: string
    subtitle?: string
    loading?: boolean
    border?: boolean
  }>(),
  { subtitle: '', loading: false, border: true },
)
</script>

<style scoped>
.settings-card {
  margin-bottom: 14px;
}

.settings-card-icon {
  display: inline-grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-inline-end: 10px;
  border-radius: var(--r-xs);
  background: var(--brand-soft);
  color: var(--sf-accent-primary, var(--brand-1));
}

.settings-card-title {
  font-size: var(--fs-lg);
  font-weight: 700;
  color: var(--text-1);
  line-height: 1.4;
  white-space: normal;
}
</style>
