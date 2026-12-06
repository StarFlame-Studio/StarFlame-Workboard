<template>
  <div>
    <v-card class="pa-4" variant="flat">
      <div class="list-toolbar">
        <div>
          <div class="text-subtitle-1 font-weight-bold">版本更新日志</div>
          <div class="text-caption text-medium-emphasis">
            默认内容随代码发布；这里改的是覆盖层，只影响网页端与桌面端的展示，不动版本号。
          </div>
        </div>
        <v-spacer />
        <v-btn icon="mdi-refresh" variant="text" :loading="loading" @click="load" />
      </div>

      <v-alert class="mb-3" density="compact" type="info" variant="tonal">
        只有超级管理员能编辑。覆盖按字段合并：某次只改摘要，详情仍是代码里的默认内容；点「恢复默认」即可撤销该版本的全部覆盖。
      </v-alert>

      <v-expansion-panels class="release-panels" flat variant="accordion">
        <v-expansion-panel v-for="row in rows" :key="row.entry.version" :value="row.entry.version">
          <v-expansion-panel-title>
            <div class="panel-title">
              <span class="panel-version">v{{ row.entry.version }}</span>
              <v-chip v-if="row.edited" color="primary" size="x-small" variant="flat">已自定义</v-chip>
              <v-chip v-if="row.entry.version === currentVersion" size="x-small" variant="tonal">当前版本</v-chip>
              <span class="panel-date">{{ row.entry.date }}</span>
              <v-spacer />
              <span class="panel-flag">{{ row.downloadEnabled ? '开放下载' : '不开放下载' }}</span>
            </div>
          </v-expansion-panel-title>
          <v-expansion-panel-text>
            <div class="release-preview">
              <div v-if="row.entry.title" class="preview-title">{{ row.entry.title }}</div>
              <div class="preview-summary">{{ row.entry.summary }}</div>
            </div>
            <div class="release-actions mt-3">
              <v-btn color="primary" prepend-icon="mdi-pencil" variant="tonal" @click="openEditor(row.entry.version)">
                编辑这个版本
              </v-btn>
              <v-btn
                v-if="row.edited"
                class="ml-2"
                prepend-icon="mdi-restore"
                variant="text"
                @click="reset(row.entry.version)"
              >
                恢复默认
              </v-btn>
            </div>
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
    </v-card>

    <v-dialog v-model="editorOpen" max-width="820" persistent scrollable>
      <v-card>
        <v-card-title class="pt-4">编辑 v{{ editingVersion }} 的更新日志</v-card-title>
        <v-card-text class="editor-body">
          <v-text-field v-model="form.title" counter="60" hint="留空则不显示标题，只显示版本号与摘要" label="标题" maxlength="60" />
          <v-textarea v-model="form.summary" counter="240" label="摘要" maxlength="240" rows="2" variant="outlined" />
          <div class="editor-hint">详情按板块分开，一行一条；下面两组的格式与网页端展示一致（新增 / 优化 / 修复）。</div>
          <v-expansion-panels class="mt-2" flat variant="accordion">
            <v-expansion-panel v-for="area in AREAS" :key="area.key" :value="area.key">
              <v-expansion-panel-title>{{ area.title }}</v-expansion-panel-title>
              <v-expansion-panel-text>
                <v-textarea
                  v-for="group in CATEGORIES"
                  :key="group.key"
                  v-model="form[area.key][group.key]"
                  :label="group.title"
                  :rows="3"
                  class="mb-3"
                  variant="outlined"
                />
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>
          <v-switch v-model="form.downloadEnabled" color="primary" hide-details label="开放下载该版本（桌面端可回退/下载）" />
        </v-card-text>
        <v-card-actions class="px-4 pb-4">
          <v-btn variant="text" @click="editorOpen = false">取消</v-btn>
          <v-spacer />
          <v-btn :loading="saving" color="primary" variant="elevated" @click="save">保存</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  <ToastBar :toast="toast" />
  </div>
</template>

<script setup lang="ts">
/** 版本更新日志的后台编辑器：标题 / 摘要 / 详情（两个板块 × 三类）/ 是否开放下载。 */
import { computed, onMounted, reactive, ref } from 'vue'
import {
  type ChangelogArea,
  type ChangelogEntry,
  type ChangelogItem,
  type ReleaseNoteOverride,
} from '@starflame/shared'
import { deleteData, getData, patchData } from '@/lib/api'
import { useToast } from '@/composables/useToast'
import ToastBar from '@/components/class/ToastBar.vue'

const { toast, notify } = useToast()

const AREAS = [
  { key: 'board' as const, title: '作业看板（网页端 + 桌面端）' },
  { key: 'admin' as const, title: '后台管理面板' },
]
const CATEGORIES = [
  { key: 'added' as const, title: '新增' },
  { key: 'improved' as const, title: '优化' },
  { key: 'fixed' as const, title: '修复' },
]

type AreaForm = Record<'added' | 'improved' | 'fixed', string>
type AreaKey = 'board' | 'admin'

const loading = ref(false)
const saving = ref(false)
const currentVersion = ref('')
const entries = ref<ChangelogEntry[]>([])
const overrides = ref<Record<string, ReleaseNoteOverride>>({})

function itemText(item: ChangelogItem): string {
  return typeof item === 'string' ? item : item.text
}

function areaToText(area: ChangelogArea | undefined): AreaForm {
  return {
    added: (area?.added ?? []).map(itemText).join('\n'),
    improved: (area?.improved ?? []).map(itemText).join('\n'),
    fixed: (area?.fixed ?? []).map(itemText).join('\n'),
  }
}

function textToArea(form: AreaForm): ChangelogArea | null {
  const out: ChangelogArea = {}
  for (const group of CATEGORIES) {
    const items = form[group.key]
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
    if (items.length > 0) out[group.key] = items
  }
  return Object.keys(out).length > 0 ? out : null
}

const rows = computed(() => {
  return entries.value.map((base) => {
    const override = overrides.value[base.version]
    const title = override?.title ?? base.title
    const summary = override?.summary ?? base.summary
    const downloadEnabled = override?.downloadEnabled ?? base.downloadEnabled ?? base.desktop !== false
    return {
      entry: { ...base, title, summary } as ChangelogEntry,
      edited: Boolean(override),
      downloadEnabled,
    }
  })
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const data = await getData<{ entries: ChangelogEntry[]; overrides: Record<string, ReleaseNoteOverride> }>('/admin/release-notes')
    entries.value = data.entries ?? []
    overrides.value = data.overrides ?? {}
    // 当前版本只用于打标记，取列表首项即可
    currentVersion.value = entries.value[0]?.version ?? ''
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载失败', 'error')
  } finally {
    loading.value = false
  }
}

const editorOpen = ref(false)
const editingVersion = ref('')
const form = reactive<{
  title: string
  summary: string
  board: AreaForm
  admin: AreaForm
  downloadEnabled: boolean
}>({
  title: '',
  summary: '',
  board: areaToText(undefined),
  admin: areaToText(undefined),
  downloadEnabled: true,
})

function openEditor(version: string): void {
  const base = entries.value.find((entry) => entry.version === version)
  if (!base) return
  const override = overrides.value[version]
  const areaOf = (key: AreaKey): ChangelogArea | undefined => override?.[key] ?? base[key]
  editingVersion.value = version
  form.title = override?.title ?? base.title ?? ''
  form.summary = override?.summary ?? base.summary ?? ''
  form.board = areaToText(areaOf('board'))
  form.admin = areaToText(areaOf('admin'))
  form.downloadEnabled = override?.downloadEnabled ?? base.downloadEnabled ?? base.desktop !== false
  editorOpen.value = true
}

async function save(): Promise<void> {
  saving.value = true
  try {
    await patchData(`/admin/release-notes/${encodeURIComponent(editingVersion.value)}`, {
      title: form.title,
      summary: form.summary,
      board: textToArea(form.board),
      admin: textToArea(form.admin),
      downloadEnabled: form.downloadEnabled,
    })
    editorOpen.value = false
    notify('已保存')
    await load()
  } catch (error) {
    notify(error instanceof Error ? error.message : '保存失败', 'error')
  } finally {
    saving.value = false
  }
}

async function reset(version: string): Promise<void> {
  try {
    await deleteData(`/admin/release-notes/${encodeURIComponent(version)}`)
    notify('已恢复默认')
    await load()
  } catch (error) {
    notify(error instanceof Error ? error.message : '恢复失败', 'error')
  }
}

onMounted(load)
</script>

<style scoped>
.list-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.panel-title {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}
.panel-version {
  font-weight: 700;
  letter-spacing: 0.01em;
}
.panel-date,
.panel-flag {
  font-size: 12px;
  color: rgba(var(--v-theme-on-surface), 0.6);
}
.release-preview {
  padding: 2px 2px 0;
}
.preview-title {
  font-weight: 600;
  margin-bottom: 4px;
}
.preview-summary {
  font-size: 13px;
  color: rgba(var(--v-theme-on-surface), 0.72);
  white-space: pre-wrap;
}
.editor-body {
  max-height: 64vh;
}
.editor-hint {
  font-size: 12px;
  color: rgba(var(--v-theme-on-surface), 0.6);
  margin: 4px 0 8px;
}
@media (max-width: 600px) {
  .panel-date,
  .panel-flag {
    display: none;
  }
}
</style>
