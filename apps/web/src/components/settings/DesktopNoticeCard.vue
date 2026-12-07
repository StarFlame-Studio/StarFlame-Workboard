<template>
  <settings-card
    icon="mdi-message-badge-outline"
    subtitle="桌面端收到新通知时用哪些方式提醒；这些设置只保存在这台电脑上，不参与班级云端同步"
    title="桌面通知显示"
  >
    <v-alert class="mb-4" density="compact" type="info" variant="tonal">
      悬浮窗会在屏幕选定角落弹出，不抢鼠标、不抢键盘焦点，因此不会打断正在进行的投屏或课堂操作。
      同时开启系统通知时，右下角要留给系统通知横幅，悬浮窗只能选择其他三个角。
    </v-alert>

    <v-list class="mb-2">
      <template v-for="(mode, index) in modeOptions" :key="mode.value">
        <v-list-item>
          <template #prepend><v-icon class="mr-3" :icon="mode.icon" /></template>
          <v-list-item-title>{{ mode.title }}</v-list-item-title>
          <v-list-item-subtitle class="desktop-notice-desc">{{ mode.desc }}</v-list-item-subtitle>
          <template #append>
            <v-switch
              color="primary"
              density="comfortable"
              hide-details
              :model-value="modes.includes(mode.value)"
              @update:model-value="(v) => toggleMode(mode.value, Boolean(v))"
            />
          </template>
        </v-list-item>
        <v-divider v-if="index < modeOptions.length - 1" class="my-2" />
      </template>
    </v-list>

    <v-alert v-if="hint" class="mb-4" closable density="compact" type="warning" variant="tonal" @click:close="hint = ''">
      {{ hint }}
    </v-alert>

    <div class="desktop-notice-section">
      <div class="desktop-notice-label">
        <v-icon icon="mdi-dock-window" size="small" />
        <span>悬浮窗显示位置</span>
      </div>
      <div class="desktop-notice-positions">
        <v-btn
          v-for="option in positionOptions"
          :key="option.value"
          class="desktop-notice-position"
          :color="position === option.value ? 'primary' : undefined"
          :disabled="positionBlocked(option.value)"
          :prepend-icon="option.icon"
          :variant="position === option.value ? 'flat' : 'tonal'"
          @click="choosePosition(option.value)"
        >
          {{ option.title }}
        </v-btn>
      </div>
      <p v-if="bottomRightBlocked" class="desktop-notice-hint">
        <v-icon color="warning" icon="mdi-alert-circle-outline" size="small" />
        右下角被系统通知占用，已不可选；要放在右下角请先关闭「系统通知」。
      </p>
      <p v-else class="desktop-notice-hint">
        <v-icon icon="mdi-information-outline" size="small" />
        普通通知停留约 10 秒，加急通知停留约 30 秒；多条通知会依次显示。
      </p>
    </div>

    <template #actions>
      <v-btn prepend-icon="mdi-eye-outline" variant="tonal" @click="previewPopup">预览悬浮窗</v-btn>
      <v-btn prepend-icon="mdi-bell-outline" variant="tonal" @click="previewSystem">预览系统通知</v-btn>
      <v-btn color="primary" prepend-icon="mdi-content-save" variant="elevated" @click="$emit('save')">保存设置</v-btn>
    </template>
  </settings-card>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import SettingsCard from '@/components/settings/SettingsCard.vue'
import { currentTheme } from '@/lib/theme'
import { ensureNoticePermission, sendSystemNotice } from '@/lib/systemNotify'
import { showNoticePopup } from '@/lib/platform'
import {
  DEFAULT_NOTICE_POPUP_POSITION,
  NOTICE_DISPLAY_MODES_KEY,
  NOTICE_DISPLAY_MODE_OPTIONS,
  NOTICE_POPUP_POSITION_KEY,
  NOTICE_POPUP_POSITION_OPTIONS,
  normalizeNoticeDisplayModes,
  normalizeNoticePopupPosition,
  resolveNoticePopupPosition,
  type NoticeDisplayMode,
  type NoticePopupPosition,
} from '@/lib/noticeDisplay'

const props = defineProps<{ model: Record<string, unknown> }>()
const emit = defineEmits<{ (e: 'update', key: string, value: unknown): void; (e: 'save'): void }>()

const MODE_ICONS: Record<NoticeDisplayMode, string> = {
  popup: 'mdi-card-text-outline',
  system: 'mdi-bell-outline',
}
const POSITION_ICONS: Record<NoticePopupPosition, string> = {
  'top-left': 'mdi-arrow-top-left',
  'top-right': 'mdi-arrow-top-right',
  'bottom-left': 'mdi-arrow-bottom-left',
  'bottom-right': 'mdi-arrow-bottom-right',
}

const modeOptions = NOTICE_DISPLAY_MODE_OPTIONS.map((option) => ({ ...option, icon: MODE_ICONS[option.value] }))
const positionOptions = NOTICE_POPUP_POSITION_OPTIONS.map((option) => ({ ...option, icon: POSITION_ICONS[option.value] }))

const hint = ref('')
const modes = computed<NoticeDisplayMode[]>(() =>
  normalizeNoticeDisplayModes(props.model[NOTICE_DISPLAY_MODES_KEY]),
)
const position = computed<NoticePopupPosition>(() =>
  resolveNoticePopupPosition(
    modes.value,
    normalizeNoticePopupPosition(props.model[NOTICE_POPUP_POSITION_KEY]),
  ),
)
const bottomRightBlocked = computed(() => modes.value.includes('popup') && modes.value.includes('system'))

/** 写入显示方式；至少保留一种，同时开启两种时把右下角自动挪走 */
function applyModes(next: NoticeDisplayMode[]): void {
  if (next.length === 0) {
    hint.value = '至少要保留一种提醒方式，否则新通知不会主动提醒。'
    return
  }
  const both = next.includes('popup') && next.includes('system')
  const stored = normalizeNoticePopupPosition(props.model[NOTICE_POPUP_POSITION_KEY])
  emit('update', NOTICE_DISPLAY_MODES_KEY, next)
  hint.value = ''
  if (both && stored === 'bottom-right') {
    emit('update', NOTICE_POPUP_POSITION_KEY, DEFAULT_NOTICE_POPUP_POSITION)
    hint.value = '右下角已留给系统通知，悬浮窗位置自动改为右上角。'
  }
}

function toggleMode(mode: NoticeDisplayMode, on: boolean): void {
  const next = new Set<NoticeDisplayMode>(modes.value)
  if (on) next.add(mode)
  else next.delete(mode)
  applyModes([...next])
}

function positionBlocked(value: NoticePopupPosition): boolean {
  return value === 'bottom-right' && bottomRightBlocked.value
}

function choosePosition(value: NoticePopupPosition): void {
  if (positionBlocked(value)) return
  emit('update', NOTICE_POPUP_POSITION_KEY, value)
}

/** 试显示一条悬浮窗通知：只在桌面端可用 */
async function previewPopup(): Promise<void> {
  const shown = await showNoticePopup({
    title: '预览通知',
    content: '悬浮窗会出现在所选角落，约 10 秒后自动收起，不打断大屏上的任何操作。',
    urgent: false,
    position: position.value,
    theme: currentTheme() === 'dark' ? 'dark' : 'light',
    preview: true,
  })
  hint.value = shown ? '' : '当前不是桌面端客户端，悬浮窗预览只在星焰作业板桌面端可用。'
}

/** 试发一条系统通知：需要系统通知权限 */
async function previewSystem(): Promise<void> {
  const granted = await ensureNoticePermission()
  if (!granted) {
    hint.value = '系统通知权限未开启：请在系统设置里允许星焰作业板发送通知后再试。'
    return
  }
  hint.value = ''
  sendSystemNotice('预览通知', '系统通知会出现在屏幕右下角的通知中心里。')
}
</script>

<style scoped>
.desktop-notice-desc {
  display: block;
  margin-top: 2px;
  color: rgba(var(--v-theme-on-surface), 0.66);
  font-size: var(--fs-sm);
  line-height: 1.5;
  white-space: normal;
}

.desktop-notice-section {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.1);
}

.desktop-notice-label {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  color: rgba(var(--v-theme-on-surface), 0.82);
  font-size: var(--fs-base);
  font-weight: 600;
}

.desktop-notice-positions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.desktop-notice-position {
  min-width: 104px;
}

@media (max-width: 560px) {
  .desktop-notice-position {
    flex: 1 1 calc(50% - 8px);
    min-width: 0;
  }
}

.desktop-notice-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 10px 0 0;
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: var(--fs-sm);
  line-height: 1.55;
}
</style>
