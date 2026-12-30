<template>
  <img :src="sheep" alt="" draggable="false" />
</template>

<script setup lang="ts">
import classic from '@/assets/new-year-sheep.svg'
import scarf from '@/assets/new-year-sheep-scarf.svg'
import lucky from '@/assets/new-year-sheep-lucky.svg'

const styles = [classic, scarf, lucky]
const sheep = styles[Math.floor(Math.random() * styles.length)]
</script>

<style scoped>
img {
  pointer-events: none;
  user-select: none;
}
</style>
