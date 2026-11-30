<template>
  <header class="admin-page-header">
    <div class="admin-page-header__copy">
      <div v-if="$slots.context" class="admin-page-header__context"><slot name="context" /></div>
      <h1 class="admin-page-header__title">{{ title }}</h1>
      <p v-if="description" class="admin-page-header__description">{{ description }}</p>
      <div v-if="$slots.meta" class="admin-page-header__meta"><slot name="meta" /></div>
    </div>
    <div v-if="$slots.actions" class="admin-page-header__actions"><slot name="actions" /></div>
  </header>
</template>

<script setup lang="ts">
defineProps<{ title: string; description?: string }>()
</script>
