<!--
  胶囊玻璃：v-btn / v-chip 是 inline-flex 且内容包在 .v-btn__content 里，
  没法把背景层塞进按钮内部，所以在外面套一层 inline-flex 的 span 当宿主，
  玻璃层绝对定位铺满它，按钮本身保持在上层（见 styles/liquid-glass.scss）。
-->
<template>
  <span class="sf-glass-pill">
    <GlassLayer />
    <slot />
  </span>
</template>

<script setup lang="ts">
import GlassLayer from './GlassLayer.vue'
</script>
