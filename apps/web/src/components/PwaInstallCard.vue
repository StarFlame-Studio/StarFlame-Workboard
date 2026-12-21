<template>
  <v-card v-if="visible" border class="pwa-install-card mt-4" variant="flat">
    <LiquidGlass />
    <div class="pwa-head">
      <div class="pwa-head-icon" aria-hidden="true">
        <v-icon icon="mdi-monitor-cellphone" size="26" />
      </div>
      <div class="pwa-head-text">
        <div class="pwa-title">安装应用与授权</div>
        <div class="pwa-sub">手动点选下方项目请求安装和权限，也可以直接关闭</div>
      </div>
      <v-chip class="pwa-progress" color="primary" size="small" variant="tonal">
        {{ doneCount }}/{{ items.length }} 已完成
      </v-chip>
    </div>

    <div class="pwa-items">
      <div
        v-for="item in items"
        :key="item.key"
        class="pwa-item"
        :class="{ 'is-done': item.done }"
        :data-key="item.key"
        role="button"
        tabindex="0"
        @click="handle(item)"
        @keydown.enter.prevent="handle(item)"
        @keydown.space.prevent="handle(item)"
      >
        <div class="pwa-item-top">
          <span class="pwa-item-icon" aria-hidden="true">
            <v-icon :color="item.color" size="22">{{ item.icon }}</v-icon>
          </span>
          <span class="pwa-item-title">{{ item.title }}</span>
          <v-chip class="pwa-item-status" :color="item.done ? 'success' : 'grey'" size="small" variant="tonal">
            {{ item.done ? '已授权' : '待授权' }}
          </v-chip>
          <v-btn
            class="pwa-item-tip"
            icon="mdi-information-outline"
            size="x-small"
            variant="text"
            @click.stop="showTip(item)"
          />
        </div>
        <div class="pwa-item-desc">{{ item.desc }}</div>
      </div>
    </div>

    <div class="pwa-actions">
      <v-btn class="pwa-close-btn" variant="outlined" prepend-icon="mdi-close" @click="dismiss">关闭</v-btn>
      <v-spacer />
      <v-btn class="pwa-all-btn" color="primary" prepend-icon="mdi-check-all" variant="elevated" @click="handleAll">
        一次处理全部
      </v-btn>
    </div>
  </v-card>

  <v-snackbar v-model="tip.show" :timeout="2600">{{ tip.text }}</v-snackbar>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import { ds } from '@/lib/dataSource'

interface Item {
  key: string
  title: string
  desc: string
  icon: string
  color: string
  done: boolean
}

const DISMISS_KEY = 'sf.pwaCardDismissed'
/** 本地数据模式不支持通知，权限项一并隐藏 */
const noticeUnsupported = computed(() => ds.mode === 'local')

const visible = ref(false)
const installPrompt = ref<{ prompt: () => Promise<void> } | null>(null)
const installed = ref(false)
const notified = ref(false)
const persisted = ref(false)
const tip = reactive({ show: false, text: '' })

const items = computed<Item[]>(() => {
  const list: Item[] = [
    { key: 'install', title: '安装应用', desc: '将网站安装为独立应用，便于快速启动', icon: 'mdi-download-box-outline', color: 'primary', done: installed.value },
    { key: 'storage', title: '离线存储', desc: '启用持久化存储以获得更可靠的离线体验', icon: 'mdi-database-outline', color: 'info', done: persisted.value },
  ]
  // 本地数据模式没有通知功能，不提示申请通知权限
  if (!noticeUnsupported.value) {
    list.splice(1, 0, {
      key: 'notify',
      title: '通知权限',
      desc: '允许接收作业、考试等通知提醒',
      icon: 'mdi-bell-outline',
      color: 'warning',
      done: notified.value,
    })
  }
  return list
})
const doneCount = computed(() => items.value.filter((item) => item.done).length)

function isMobileDevice(): boolean {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
}

async function refreshStatus(): Promise<void> {
  installed.value = window.matchMedia('(display-mode: standalone)').matches
  notified.value = typeof Notification !== 'undefined' && Notification.permission === 'granted'
  try {
    persisted.value = (await navigator.storage?.persisted?.()) ?? false
  } catch {
    persisted.value = false
  }
}

function dismiss(): void {
  visible.value = false
  localStorage.setItem(DISMISS_KEY, '1')
}

function showTip(item: Item): void {
  tip.text = item.desc
  tip.show = true
}

async function handle(item: Item): Promise<void> {
  if (item.key === 'install') {
    if (installed.value) {
      tip.text = '已经安装过了'
      tip.show = true
      return
    }
    if (installPrompt.value) {
      await installPrompt.value.prompt()
      installPrompt.value = null
      await refreshStatus()
      return
    }
    tip.text = isMobileDevice() ? '请用浏览器菜单「添加到主屏幕」' : '当前浏览器未提供安装入口'
    tip.show = true
    return
  }

  if (item.key === 'notify') {
    if (typeof Notification === 'undefined') {
      tip.text = '当前浏览器不支持通知'
      tip.show = true
      return
    }
    const result = await Notification.requestPermission()
    notified.value = result === 'granted'
    return
  }

  if (item.key === 'storage') {
    try {
      persisted.value = await navigator.storage.persist()
      tip.text = persisted.value ? '已启用持久化存储' : '浏览器暂不同意'
      tip.show = true
    } catch {
      tip.text = '当前环境不支持'
      tip.show = true
    }
  }
}

async function handleAll(): Promise<void> {
  for (const item of items.value) {
    if (!item.done) await handle(item)
  }
  await refreshStatus()
}

function onInstallPrompt(event: Event): void {
  event.preventDefault()
  installPrompt.value = event as unknown as { prompt: () => Promise<void> }
}

function onInstalled(): void {
  installed.value = true
  installPrompt.value = null
}

onMounted(async () => {
  await refreshStatus()
  const dismissed = localStorage.getItem(DISMISS_KEY) === '1'
  const allDone = installed.value && notified.value && persisted.value
  visible.value = !dismissed && !allDone
  window.addEventListener('beforeinstallprompt', onInstallPrompt)
  window.addEventListener('appinstalled', onInstalled)
})
</script>

<style scoped>
.pwa-install-card {
  position: relative;
  overflow: hidden;
  border-radius: var(--r-xl, 24px) !important;
}

.pwa-head {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 20px 20px 12px;
}

.pwa-head-icon {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid rgba(var(--v-theme-primary), 0.24);
  border-radius: 14px;
  background: linear-gradient(135deg, rgba(var(--v-theme-primary), 0.24), rgba(var(--v-theme-primary), 0.08));
  color: rgb(var(--v-theme-primary));
}

.pwa-head-text {
  flex: 1 1 auto;
  min-width: 0;
}

.pwa-title {
  font-size: var(--fs-lg, 16px);
  font-weight: 700;
  line-height: 1.35;
}

.pwa-progress {
  flex: 0 0 auto;
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
}

.pwa-sub {
  margin-top: 4px;
  color: rgba(var(--v-theme-on-surface), 0.68);
  white-space: normal !important;
  line-height: 1.5;
  font-size: var(--fs-sm);
}

.pwa-items {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
  gap: 10px;
  padding: 8px 16px 14px;
}

.pwa-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 13px 14px 14px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  border-radius: 16px;
  background: rgba(var(--v-theme-on-surface), 0.035);
  cursor: pointer;
  outline: none;
  transition: background-color 0.18s ease, border-color 0.18s ease, transform 0.18s ease;
}

.pwa-item:hover {
  border-color: rgba(var(--v-theme-primary), 0.34);
  background: rgba(var(--v-theme-on-surface), 0.075);
  transform: translateY(-1px);
}

.pwa-item:focus-visible {
  border-color: rgba(var(--v-theme-primary), 0.7);
  box-shadow: 0 0 0 2px rgba(var(--v-theme-primary), 0.28);
}

.pwa-item.is-done {
  border-color: rgba(var(--v-theme-success), 0.22);
}

.pwa-item-top {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.pwa-item-icon {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: rgba(var(--v-theme-primary), 0.13);
}

.pwa-item[data-key='notify'] .pwa-item-icon {
  background: rgba(var(--v-theme-warning), 0.16);
}

.pwa-item[data-key='storage'] .pwa-item-icon {
  background: rgba(var(--v-theme-info), 0.15);
}

.pwa-item-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-base, 15px);
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pwa-item-status {
  flex: 0 0 auto;
}

.pwa-item-tip {
  flex: 0 0 auto;
  opacity: 0.62;
}

.pwa-item-desc {
  color: rgba(var(--v-theme-on-surface), 0.64);
  font-size: var(--fs-sm);
  line-height: 1.5;
  white-space: normal;
}

.pwa-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px 16px;
}

.pwa-close-btn,
.pwa-all-btn {
  min-height: 42px;
  border-radius: 999px !important;
}

@media (max-width: 480px) {
  .pwa-head {
    padding: 16px 16px 10px;
    gap: 11px;
  }

  .pwa-head-icon {
    width: 40px;
    height: 40px;
    border-radius: 12px;
  }

  .pwa-progress {
    display: none;
  }

  .pwa-all-btn {
    padding-inline: 16px !important;
  }
}
</style>
