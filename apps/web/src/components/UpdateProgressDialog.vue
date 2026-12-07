<template>
  <v-dialog v-model="open" max-width="480" persistent scrollable>
    <v-card class="rounded-xl progress-dialog">
      <v-card-title class="d-flex align-center">
        <v-icon class="mr-2" color="primary">{{ headIcon }}</v-icon>
        <span class="text-h6">{{ headTitle }}</span>
      </v-card-title>
      <v-divider />
      <v-card-text class="pa-6">
        <div class="progress-text">{{ bodyText }}</div>
        <v-progress-linear
          v-if="state === 'downloading'"
          class="mt-4 progress-bar"
          color="primary"
          height="8"
          :model-value="percent"
          rounded
        />
        <div v-if="state === 'downloading'" class="progress-hint">已下载 {{ percent }}%</div>
        <div class="progress-foot">{{ footText }}</div>
      </v-card-text>
      <v-card-actions v-if="canDismiss" class="pa-4 update-actions">
        <v-btn class="update-later" variant="text" @click="dismiss">{{ silentOff ? '稍后' : '后台继续' }}</v-btn>
        <v-btn v-if="silentOff && showAutoOutsideClass" class="update-auto" variant="tonal" prepend-icon="mdi-clock-check-outline" @click="enableAutoOutsideClass">
          在非上课时段自动更新
        </v-btn>
        <v-btn v-if="showInstallNow" color="primary" prepend-icon="mdi-restart" variant="flat" @click="installNow">立即安装</v-btn>
        <v-btn v-if="showUpdateNow" color="primary" prepend-icon="mdi-flash" variant="flat" @click="runUpdateNow">
          立即更新
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
/**
 * 自动更新进行中的全局提示：检测到新版本 → 下载 → 下载完成 → 自动重启安装。
 * 弹窗只用于告知，全程不需要点击；「后台继续」只是把窗口收起，下载不中断。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { installUpdate, isDesktop, onUpdateStatus, updateNow } from '@/lib/platform'
import { desktopBridge, type SfUpdateStatus } from '@/lib/platform/desktop'
import { setSilentUpdateEnabled, silentUpdateEnabled } from '@/lib/updatePreference'

/**
 * 新桌面端把更新提示放在主进程的悬浮窗里（与通知悬浮窗同样式、可点按钮），
 * 这里就不再弹内置对话框，避免一大一小两个提示同时出现。
 */
const nativePopup = isDesktop && desktopBridge?.update?.popup === true

const open = ref(false)
const state = ref<SfUpdateStatus['state']>('idle')
const version = ref('')
/** 主进程附带的补充说明（如「上课时段，已推迟更新」） */
const hint = ref('')
const percent = ref(0)
/** 用户是否已点过「后台继续」（下载完成/开始安装时会重新弹出） */
const dismissed = ref(false)
/** 静默自动更新是否关闭（关闭时只提示，不自动下载/重启） */
const silentOff = ref(!silentUpdateEnabled())
/** 关闭静默时，停在「发现新版本」才给「在非上课时段自动更新」 */
const showAutoOutsideClass = computed(() => silentOff.value && state.value === 'available')
/** 立即更新：绕过静默开关与上课时段，下载完直接安装重启 */
const showUpdateNow = computed(() => state.value === 'available')
const showInstallNow = computed(() => state.value === 'downloaded')
let stop: (() => void) | null = null

const footText = computed(() => {
  if (silentOff.value) {
    return state.value === 'downloaded'
      ? '点「立即安装」会重启应用完成更新；也可以在「设置 → 更新」里查看进度。'
      : '点「立即更新」马上开始，下载完自动重启；或选「在非上课时段自动更新」等下课后再装。'
  }
  return '更新在后台进行，不会打断当前操作；下载完成后应用会自动重启，无需任何点击。'
})

const canDismiss = computed(() => state.value === 'available' || state.value === 'downloading' || (silentOff.value && state.value === 'downloaded'))

const headIcon = computed(() => {
  if (state.value === 'downloading' || state.value === 'available') return 'mdi-cloud-download-outline'
  return 'mdi-restart-alert'
})

const headTitle = computed(() => {
  if (!silentOff.value && state.value === 'available' && /推迟/.test(hint.value)) return '将在课后自动更新'
  if (silentOff.value && state.value === 'available') return '已发现新版本'
  if (silentOff.value && state.value === 'downloaded') return '新版本已下载'
  if (state.value === 'downloading' || state.value === 'available') return '正在下载新版本'
  return '正在进行更新'
})

const bodyText = computed(() => {
  const v = version.value ? 'v' + version.value : '新版本'
  if (silentOff.value) {
    if (state.value === 'available') {
      return '发现 ' + v + '。静默更新已关闭，不会自动下载，也不会自动重启。'
    }
    if (state.value === 'downloaded') {
      return v + ' 已下载完成。静默更新已关闭，点「立即安装」重启完成更新。'
    }
  }
  if (state.value === 'available' && /推迟/.test(hint.value)) {
    return '发现 ' + v + '，当前是上课时段，已推迟到课后自动下载安装；也可以点「立即更新」现在就更新。'
  }
  if (state.value === 'available' || state.value === 'downloading') {
    return '发现 ' + v + '，正在后台下载，下载完成后会自动重启完成更新，无需任何操作。'
  }
  if (state.value === 'downloaded') {
    return v + ' 已下载完成，正在自动重启安装，请稍候…'
  }
  return '正在安装 ' + v + ' 并重启应用，请稍候…'
})

function apply(status: SfUpdateStatus | null): void {
  if (!status) return
  if (nativePopup) {
    // 悬浮窗已经推送了同样的状态，内置弹窗保持关闭
    open.value = false
    return
  }
  silentOff.value = !silentUpdateEnabled()
  state.value = status.state
  if (status.version) version.value = status.version
  hint.value = status.message ?? ''
  percent.value = Math.max(0, Math.min(100, Math.round(status.percent ?? 0)))
  const relevant = status.state === 'available' || status.state === 'downloading' || status.state === 'downloaded' || status.state === 'installing'
  if (!relevant) {
    open.value = false
    return
  }
  // 下载完成 / 开始安装一定要重新弹出，确保用户知道马上要重启
  if (status.state === 'downloaded' || status.state === 'installing') dismissed.value = false
  if (!dismissed.value) open.value = true
}

/**
 * 「在非上课时段自动更新」：重新打开静默自动更新。
 * 主进程会立刻按作息判断——上课中就挂到下课 5 分钟后，非上课时段立即开始下载并静默安装。
 */
function enableAutoOutsideClass(): void {
  setSilentUpdateEnabled(true)
  silentOff.value = false
  dismissed.value = true
  open.value = false
}

async function installNow(): Promise<void> {
  dismissed.value = true
  open.value = false
  await installUpdate()
}

/** 立即更新：下载完直接安装重启，上课时段也不推迟 */
function runUpdateNow(): void {
  dismissed.value = true
  void updateNow().catch(() => undefined)
}

function dismiss(): void {
  dismissed.value = true
  open.value = false
}

onMounted(() => {
  if (!isDesktop) return
  // 先取当前状态：页面切换（整页刷新）后若 Downloading 仍在进行，同样要提示
  void desktopBridge
    ?.update.status()
    .then(apply)
    .catch(() => {})
  stop = onUpdateStatus(apply)
})

onBeforeUnmount(() => {
  stop?.()
})
</script>

<style scoped>
.progress-text {
  font-size: var(--fs-md);
  line-height: 1.8;
  color: var(--text-1);
}

.progress-bar {
  border-radius: 999px;
}

.progress-hint {
  margin-top: 8px;
  font-size: var(--fs-xs);
  color: var(--text-3);
}

.update-actions {
  gap: 8px;
  justify-content: flex-end;
}

@media (max-width: 480px) {
  /* 窄屏只保留「立即更新 / 立即安装」与「稍后」，避免一行塞三个按钮 */
  .update-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .update-actions .update-auto {
    display: none;
  }

  .update-actions .v-btn {
    width: 100%;
    margin-inline: 0;
  }
}

.progress-foot {
  margin-top: 14px;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--text-3);
}
</style>
