<template>
  <settings-card
    :border="true"
    icon="mdi-lifebuoy"
    subtitle="常见问题、故障排查，以及直接找开发者反馈"
    title="帮助与反馈"
  >
    <!-- 常见问题 -->
    <section class="hf-section">
      <h3 class="hf-heading">
        <v-icon icon="mdi-comment-question-outline" size="18" />
        常见问题
      </h3>
      <v-expansion-panels class="hf-faq" flat variant="accordion">
        <v-expansion-panel v-for="item in FAQ_ITEMS" :key="item.id" class="hf-faq-panel" elevation="0">
          <v-expansion-panel-title class="hf-faq-title">
            <span class="hf-faq-group">{{ item.group }}</span>
            <span class="hf-faq-question">{{ item.question }}</span>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <p class="hf-answer">{{ item.answer }}</p>
            <v-btn
              v-if="item.tab"
              class="hf-goto"
              color="primary"
              size="small"
              variant="text"
              @click="emit('navigate', item.tab)"
            >
              去设置
              <v-icon end icon="mdi-arrow-right" size="14" />
            </v-btn>
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
    </section>

    <!-- 提交反馈 -->
    <section class="hf-section">
      <h3 class="hf-heading">
        <v-icon icon="mdi-message-alert-outline" size="18" />
        反馈问题
      </h3>
      <p class="hf-hint">
        描述得越具体（哪个页面、点了什么、看到什么提示），我们定位得越快。反馈会带着当前版本号和页面一起提交。
      </p>
      <div class="hf-form">
        <v-select
          v-model="form.category"
          class="hf-category"
          density="compact"
          :items="CATEGORY_OPTIONS"
          label="问题类型"
          variant="outlined"
        />
        <v-textarea
          v-model="form.content"
          auto-grow
          class="hf-content"
          counter="2000"
          :hint="contentHint"
          label="详细描述"
          maxlength="2000"
          persistent-hint
          placeholder="例如：点「保存作业」后提示网络错误，作业没存上。"
          rows="3"
          variant="outlined"
        />
        <v-text-field
          v-model="form.contact"
          class="hf-contact"
          density="compact"
          hint="选填，方便我们回访确认（微信/QQ/手机号）"
          label="联系方式"
          maxlength="64"
          persistent-hint
          variant="outlined"
        />
        <div class="hf-logs">
          <v-switch
            v-model="attachLogs"
            color="primary"
            density="compact"
            hide-details
            inset
            label="附加诊断日志（推荐）"
          />
          <span class="hf-logs-meta">{{ logsMeta }}</span>
        </div>
        <p class="hf-logs-hint">
          日志只包含最近的报错、主题与窗口尺寸、浏览器版本等运行信息，不含账号密码与通知内容；不勾选就只提交你填的内容。
        </p>
        <div class="hf-actions">
          <span class="hf-meta">当前版本 v{{ appVersion }}（{{ appVersionCode }}）</span>
          <v-spacer />
          <v-btn
            :disabled="!canSubmit"
            :loading="submitting"
            color="primary"
            prepend-icon="mdi-send"
            rounded="pill"
            size="small"
            variant="flat"
            @click="submit"
          >
            提交反馈
          </v-btn>
        </div>
        <v-alert v-if="submitTip" class="mt-2" density="compact" :type="submitTip.type" variant="tonal">
          {{ submitTip.text }}
        </v-alert>
      </div>
    </section>

    <!-- 我的反馈 -->
    <section class="hf-section">
      <h3 class="hf-heading">
        <v-icon icon="mdi-forum-outline" size="18" />
        我的反馈
        <v-progress-circular v-if="loading" class="ml-2" indeterminate size="14" width="2" />
        <v-btn
          v-else
          class="ml-1"
          :disabled="loading"
          size="x-small"
          variant="text"
          @click="loadMine"
        >
          <v-icon icon="mdi-refresh" size="14" />
        </v-btn>
      </h3>
      <p v-if="!loading && mine.length === 0" class="hf-empty">还没有提交过反馈。遇到问题随时在下面留言。</p>
      <v-list v-else class="hf-list" density="compact">
        <v-list-item v-for="item in mine" :key="item.id" class="hf-item">
          <div class="hf-item-head">
            <v-chip :color="statusColor(item.status)" size="x-small" variant="tonal">
              {{ FEEDBACK_STATUS_LABELS[item.status] }}
            </v-chip>
            <span class="hf-item-cat">{{ FEEDBACK_CATEGORY_LABELS[item.category] }}</span>
            <span v-if="item.hasLogs" class="hf-item-logs">含日志</span>
            <span class="hf-item-time">{{ formatTime(item.createdAt) }}</span>
          </div>
          <p class="hf-item-content">{{ item.content }}</p>
          <div v-if="item.reply" class="hf-reply">
            <span class="hf-reply-label">
              <v-icon icon="mdi-reply" size="13" />
              开发者回复
            </span>
            <p class="hf-reply-text">{{ item.reply }}</p>
          </div>
        </v-list-item>
      </v-list>
    </section>
  </settings-card>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_LABELS,
  type FeedbackCategory,
  type FeedbackItem,
  type FeedbackStatus,
} from '@starflame/shared'
import { apiBase, getData, postData } from '@/lib/api'
import { appVersion, appVersionCode, loadAppVersion } from '@/lib/appVersion'
import { FAQ_ITEMS } from '@/lib/faq'
import { buildDiagnosticLog, diagnosticEntryCount, estimateDiagnosticSize, type DiagnosticExtra } from '@/lib/diagnostics'
import SettingsCard from '@/components/settings/SettingsCard.vue'

const emit = defineEmits<{ navigate: [tab: string] }>()
const props = defineProps<{ page?: string }>()

const CATEGORY_OPTIONS = (Object.keys(FEEDBACK_CATEGORY_LABELS) as FeedbackCategory[]).map((value) => ({
  value,
  title: FEEDBACK_CATEGORY_LABELS[value],
}))

const form = reactive<{ category: FeedbackCategory; content: string; contact: string }>({
  category: 'bug',
  content: '',
  contact: '',
})

const mine = ref<FeedbackItem[]>([])
const loading = ref(false)
const submitting = ref(false)
/** 默认带上诊断日志：报障时最缺的就是「当时报了什么错」，用户仍可一键取消 */
const attachLogs = ref(true)
const logBytes = ref(0)
const logCount = ref(0)
const submitTip = ref<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null)

const logExtras = (): DiagnosticExtra => ({
  平台: typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron') ? '桌面端' : '浏览器',
  服务器: apiBase,
})

const logsMeta = computed(() => {
  if (!attachLogs.value) return '不附带日志'
  const size = `约 ${(logBytes.value / 1024).toFixed(1)} KB`
  if (logCount.value === 0) return `本次运行没有报错 · ${size} 环境信息`
  return `约 ${(logBytes.value / 1024).toFixed(1)} KB · ${logCount.value} 条事件`
})

function refreshLogMeta(): void {
  if (!attachLogs.value) {
    logBytes.value = 0
    logCount.value = 0
    return
  }
  logBytes.value = estimateDiagnosticSize(logExtras())
  logCount.value = diagnosticEntryCount()
}

const trimmed = computed(() => form.content.trim())
const canSubmit = computed(() => trimmed.value.length >= 5 && !submitting.value)
const contentHint = computed(() =>
  trimmed.value.length > 0 && trimmed.value.length < 5 ? '再写几个字，方便我们判断问题' : '',
)

function statusColor(status: FeedbackStatus): string {
  if (status === 'replied') return 'success'
  if (status === 'processing') return 'info'
  if (status === 'closed') return 'default'
  return 'warning'
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function loadMine(): Promise<void> {
  loading.value = true
  try {
    const data = await getData<{ items: FeedbackItem[] }>('/feedback')
    mine.value = Array.isArray(data?.items) ? data.items : []
  } catch {
    // 读取失败不打扰用户：列表留空，提交仍然可用
  } finally {
    loading.value = false
  }
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return
  submitting.value = true
  submitTip.value = null
  try {
    const created = await postData<FeedbackItem>('/feedback', {
      category: form.category,
      content: trimmed.value,
      contact: form.contact.trim() || null,
      page: props.page ?? 'settings',
      appVersion: `${appVersion.value} (${appVersionCode.value})`,
      logs: attachLogs.value ? buildDiagnosticLog(logExtras()) : null,
    })
    mine.value = [created, ...mine.value]
    form.content = ''
    form.contact = ''
    submitTip.value = { type: 'success', text: '已提交，我们会尽快看。回复会出现在下面「我的反馈」里。' }
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    submitTip.value = {
      type: 'error',
      text: message.includes('网络') ? '网络不通，反馈没发出去，请检查网络后重试。' : `提交失败：${message || '请稍后重试'}`,
    }
  } finally {
    submitting.value = false
  }
}

watch(attachLogs, refreshLogMeta)

onMounted(() => {
  void loadAppVersion()
  void loadMine()
  refreshLogMeta()
})
</script>

<style scoped>
.hf-section + .hf-section {
  margin-top: 20px;
  padding-top: 18px;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.hf-heading {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 10px;
  font-size: var(--fs-base);
  font-weight: 600;
  color: var(--text-1);
}

.hf-hint {
  margin: 0 0 12px;
  font-size: var(--fs-sm);
  line-height: 1.6;
  color: rgba(var(--v-theme-on-surface), 0.6);
}

.hf-faq {
  border-radius: 12px;
  overflow: hidden;
}

.hf-faq-panel + .hf-faq-panel {
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.hf-faq-title {
  font-size: var(--fs-md);
  min-height: 44px;
}

.hf-faq-group {
  flex: none;
  margin-inline-end: 8px;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
  font-size: var(--fs-2xs);
  line-height: 1.6;
}

.hf-faq-question {
  font-weight: 500;
}

.hf-answer {
  margin: 0 0 6px;
  font-size: var(--fs-sm);
  line-height: 1.75;
  color: rgba(var(--v-theme-on-surface), 0.8);
}

.hf-goto {
  padding-inline: 4px;
  text-transform: none;
}

.hf-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hf-category {
  max-width: 220px;
}

.hf-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.hf-meta {
  font-size: var(--fs-xs);
  color: rgba(var(--v-theme-on-surface), 0.5);
}

.hf-empty {
  margin: 0;
  padding: 10px 2px;
  font-size: var(--fs-sm);
  color: rgba(var(--v-theme-on-surface), 0.5);
}

.hf-list {
  background: transparent;
}

.hf-item {
  padding: 10px 0;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.07);
}

.hf-item:last-child {
  border-bottom: none;
}

.hf-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.hf-item-cat,
.hf-item-logs {
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(var(--v-theme-info), 0.14);
  color: rgb(var(--v-theme-info));
  font-size: var(--fs-2xs);
  line-height: 1.6;
}

.hf-item-time {
  font-size: var(--fs-2xs);
  color: rgba(var(--v-theme-on-surface), 0.5);
}

.hf-item-time {
  margin-inline-start: auto;
}

.hf-item-content {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.hf-reply {
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(var(--v-theme-primary), 0.08);
}

.hf-reply-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fs-2xs);
  font-weight: 600;
  color: rgb(var(--v-theme-primary));
}

.hf-reply-text {
  margin: 4px 0 0;
  font-size: var(--fs-sm);
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.hf-logs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
  margin-top: 4px;
}

.hf-logs :deep(.v-switch .v-label) {
  font-size: var(--fs-sm);
}

/* 日志体积提示跟随开关走，弱化到说明文字一级 */
.hf-logs-meta {
  font-size: var(--fs-xs);
  color: rgba(var(--v-theme-on-surface), 0.55);
}

.hf-logs-hint {
  margin: 2px 0 12px;
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: rgba(var(--v-theme-on-surface), 0.5);
}

@media (max-width: 600px) {
  .hf-category {
    max-width: none;
  }

  .hf-faq-group {
    display: none;
  }
}
</style>
