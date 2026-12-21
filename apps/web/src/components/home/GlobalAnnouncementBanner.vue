<script setup lang="ts">
import type { GlobalAnnouncementItem } from '@starflame/shared'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import MarqueeText from '@/components/home/MarqueeText.vue'

defineProps<{
  items: GlobalAnnouncementItem[]
}>()

const emit = defineEmits<{
  open: [item: GlobalAnnouncementItem]
}>()
</script>

<template>
  <div v-if="items.length > 0" class="global-announcements">
    <v-card
      v-for="item in items"
      :key="item.id"
      class="global-announcement cursor-pointer"
      color="amber"
      variant="tonal"
      role="button"
      tabindex="0"
      @click="emit('open', item)"
      @keydown.enter.prevent="emit('open', item)"
      @keydown.space.prevent="emit('open', item)"
    >
      <LiquidGlass />
      <v-card-text class="d-flex align-center global-announcement-body">
        <v-icon class="mr-2 global-announcement-icon" size="26">
          {{ item.type === 'notification' ? 'mdi-bell-outline' : 'mdi-bullhorn' }}
        </v-icon>
        <span class="global-announcement-tag">{{ item.type === 'notification' ? '通知' : '公告' }}</span>
        <marquee-text class="global-announcement-line">
          <span v-if="item.title" class="global-announcement-title">{{ item.title }}</span>
          <span class="global-announcement-content">{{ item.content }}</span>
        </marquee-text>
        <v-icon class="ml-2 global-announcement-arrow" size="24">mdi-chevron-right</v-icon>
      </v-card-text>
    </v-card>
  </div>
</template>

<style scoped>
.global-announcements {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-inline: 8px;
  margin-bottom: 8px;
}

.global-announcement {
  width: 100%;
  /* 用内描边画金色细线，不占布局尺寸，卡片高度才能与通知卡完全一致 */
  border: 0;
  outline: 1px solid rgba(255, 193, 7, 0.45);
  outline-offset: -1px;
  border-radius: var(--r-lg) !important;
}

.global-announcement .v-card-text {
  padding: 14px 18px !important;
  min-height: 48px !important;
}

.global-announcement-icon {
  flex: 0 0 auto;
}

.global-announcement-tag {
  flex: 0 0 auto;
  margin-right: 12px;
  padding: 0 10px;
  border-radius: 8px;
  background: rgba(255, 193, 7, 0.22);
  font-size: 14px;
  font-weight: 700;
  line-height: 26px;
  white-space: nowrap;
}

.global-announcement-line {
  min-width: 0;
  flex: 1 1 auto;
}

.global-announcement-title {
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
}

.global-announcement-content {
  margin-left: 14px;
  font-size: 17px;
  line-height: 1.4;
}

.global-announcement-arrow {
  flex: 0 0 auto;
  opacity: 0.85;
}
</style>
