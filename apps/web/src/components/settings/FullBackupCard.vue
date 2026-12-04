<template>
  <settings-card icon="mdi-database-arrow-down-outline" subtitle="把整个班级（含科目、考试配置、作息、名单与作业）打包成一个文件" title="全量备份">
    <div class="text-body-2 text-medium-emphasis mb-3">
      全量备份包含本班的<strong>全部数据与设置</strong>：科目、教师、名单与学生、作业、考试配置、考勤、通知、自定义卡片，以及作息安排与所有看板设置。
      换设备、换一体机或从本地模式迁回云端时，用它把班级整体搬过去。
    </div>

    <v-row dense>
      <v-col cols="12" sm="6">
        <v-card border class="pa-3 h-100" variant="flat">
          <div class="d-flex align-center mb-2">
            <v-icon class="mr-2" color="primary" icon="mdi-package-variant-closed" />
            <span class="text-subtitle-2 font-weight-bold">导出全量备份</span>
          </div>
          <div class="text-caption text-medium-emphasis mb-3">
            导出一个 JSON 文件，包含本班全部数据与设置。
            <template v-if="lastExport">上次导出：{{ lastExport }}</template>
          </div>
          <v-btn :loading="exporting" block color="primary" prepend-icon="mdi-download" variant="elevated" @click="doExport">
            导出全量备份
          </v-btn>
          <div v-if="preview" class="text-caption text-medium-emphasis mt-3 backup-summary">
            <span>{{ preview.subjects }} 科目</span>
            <span>{{ preview.students }} 学生</span>
            <span>{{ preview.homework }} 作业</span>
            <span>{{ preview.exams }} 考试</span>
            <span>{{ preview.notices }} 通知</span>
            <span>{{ preview.settings }} 设置项</span>
          </div>
        </v-card>
      </v-col>

      <v-col cols="12" sm="6">
        <v-card border class="pa-3 h-100" variant="flat">
          <div class="d-flex align-center mb-2">
            <v-icon class="mr-2" color="secondary" icon="mdi-package-variant" />
            <span class="text-subtitle-2 font-weight-bold">导入全量备份</span>
          </div>
          <div class="text-caption text-medium-emphasis mb-3">
            合并导入只补齐/更新已有条目，不动其他数据；覆盖导入会先清空本班现有数据。
          </div>
          <v-btn :disabled="readOnly" :loading="importing" block color="secondary" prepend-icon="mdi-upload" variant="elevated" @click="pickFile">
            选择备份文件
          </v-btn>
          <input ref="fileInput" accept=".json,application/json" class="d-none" type="file" @change="onFileChange" />
          <div v-if="readOnly" class="text-caption text-warning mt-2">当前设备为只读授权，无法导入</div>
        </v-card>
      </v-col>
    </v-row>

    <v-alert v-if="error" class="mt-3" closable density="compact" type="error" variant="tonal" @click:close="error = ''">
      {{ error }}
    </v-alert>

    <v-dialog v-model="confirm.open" max-width="580">
      <v-card>
        <v-card-title class="d-flex align-center">
          <v-icon class="mr-2" color="secondary">mdi-package-variant</v-icon>
          确认导入全量备份
          <v-spacer />
          <v-btn icon="mdi-close" variant="text" @click="confirm.open = false" />
        </v-card-title>
        <v-card-subtitle class="pb-2">{{ confirm.fileName }}</v-card-subtitle>
        <v-card-text>
          <div class="text-body-2 mb-3">
            导出自 <strong>{{ confirm.from || '未知班级' }}</strong>
            <span v-if="confirm.exportedAt">（{{ confirm.exportedAt }}）</span>，包含：
          </div>
          <v-chip-group column>
            <v-chip v-for="item in confirmChips" :key="item" size="small" variant="tonal">{{ item }}</v-chip>
          </v-chip-group>

          <v-radio-group v-model="confirm.mode" class="mt-4" hide-details>
            <v-radio color="primary" value="merge">
              <template #label>
                <div>
                  <div class="text-body-2">合并导入（推荐）</div>
                  <div class="text-caption text-medium-emphasis">同名条目更新，新条目补齐，本班独有的数据保留</div>
                </div>
              </template>
            </v-radio>
            <v-radio color="warning" value="replace">
              <template #label>
                <div>
                  <div class="text-body-2">覆盖导入</div>
                  <div class="text-caption text-medium-emphasis">先清空本班的科目、学生、作业、考试、考勤、通知与卡片，再写入备份内容</div>
                </div>
              </template>
            </v-radio>
          </v-radio-group>

          <v-alert v-if="confirm.mode === 'replace'" class="mt-3" density="compact" type="warning" variant="tonal">
            覆盖导入不可撤销，建议先导出一份当前的备份。
          </v-alert>
        </v-card-text>
        <v-card-actions>
          <v-btn variant="text" @click="confirm.open = false">取消</v-btn>
          <v-spacer />
          <v-btn :loading="importing" color="secondary" variant="elevated" @click="applyImport">开始导入</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack.show" :color="snack.color" timeout="3000">{{ snack.text }}</v-snackbar>
  </settings-card>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useSessionStore } from '@/stores/session'
import SettingsCard from '@/components/settings/SettingsCard.vue'
import { markSettingsDirty } from '@/lib/settingsDirty'
import {
  FULL_VERSION,
  countTransfer,
  exportTransfer,
  importTransfer,
  isFullPayload,
  type TransferPayload,
} from '@/lib/transfer'

const session = useSessionStore()
const readOnly = computed(() => session.readOnly)

const fileInput = ref<HTMLInputElement | null>(null)
const exporting = ref(false)
const importing = ref(false)
const error = ref('')
const lastExport = ref('')
const preview = ref<ReturnType<typeof countTransfer> | null>(null)
const snack = reactive({ show: false, text: '', color: 'success' })
const confirm = reactive({
  open: false,
  fileName: '',
  from: '',
  exportedAt: '',
  mode: 'merge' as 'merge' | 'replace',
  payload: null as TransferPayload | null,
})

const confirmChips = computed(() => {
  if (!confirm.payload) return []
  const counts = countTransfer(confirm.payload)
  const parts: string[] = []
  if (counts.subjects) parts.push(counts.subjects + ' 科目')
  if (counts.teachers) parts.push(counts.teachers + ' 教师')
  if (counts.lists) parts.push(counts.lists + ' 名单')
  if (counts.students) parts.push(counts.students + ' 学生')
  if (counts.homework) parts.push(counts.homework + ' 作业')
  if (counts.exams) parts.push(counts.exams + ' 考试')
  if (counts.attendance) parts.push(counts.attendance + ' 考勤')
  if (counts.notices) parts.push(counts.notices + ' 通知')
  if (counts.customCards) parts.push(counts.customCards + ' 卡片')
  if (counts.settings) parts.push(counts.settings + ' 设置项')
  return parts.length ? parts : ['空备份']
})

function notify(text: string, color = 'success'): void {
  snack.text = text
  snack.color = color
  snack.show = true
}

function fileNameFor(name: string): string {
  const safe = (name || 'class').replace(/[\\/:*?"<>|\s]+/g, '')
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
  return '星焰作业板全量备份-' + safe + '-' + stamp + '.json'
}

async function doExport(): Promise<void> {
  exporting.value = true
  error.value = ''
  try {
    const payload = await exportTransfer()
    const text = JSON.stringify(payload, null, 2)
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = fileNameFor(payload.class?.name ?? '')
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
    preview.value = countTransfer(payload)
    lastExport.value = new Date().toLocaleString('zh-CN', { hour12: false })
    notify('已导出全量备份（' + (text.length / 1024).toFixed(1) + ' KB）')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '导出失败'
  } finally {
    exporting.value = false
  }
}

function pickFile(): void {
  if (readOnly.value) {
    notify('当前设备为只读授权，无法导入', 'warning')
    return
  }
  fileInput.value?.click()
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  error.value = ''
  try {
    const parsed = JSON.parse(await file.text()) as unknown
    // 兼容误选「设置备份」文件：给出更具体的提示
    const maybe = parsed as { format?: string; version?: number }
    if (!isFullPayload(parsed)) {
      error.value =
        maybe?.format === 'starflame-board-settings'
          ? '这是「设置备份」文件，只含设置项；全量备份请用上方「导出全量备份」生成'
          : '文件格式不匹配：请选择本系统导出的全量备份文件'
      return
    }
    if (Number(maybe.version ?? 1) > FULL_VERSION) {
      error.value = '备份文件版本过新，请先升级客户端后再导入'
      return
    }
    confirm.payload = parsed
    confirm.fileName = file.name
    confirm.from = parsed.class?.name ?? ''
    confirm.exportedAt = parsed.exportedAt ? new Date(parsed.exportedAt).toLocaleString('zh-CN', { hour12: false }) : ''
    confirm.mode = 'merge'
    confirm.open = true
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取文件失败'
  }
}

async function applyImport(): Promise<void> {
  if (importing.value || !confirm.payload) return
  importing.value = true
  error.value = ''
  try {
    const result = await importTransfer(confirm.payload, confirm.mode)
    confirm.open = false
    markSettingsDirty()
    const total = result.subjects + result.students + result.homework + result.exams + result.notices + result.customCards
    notify(
      '导入完成：新增 ' + total + ' 条记录' + (result.local ? '（已写入本机，联网后自动同步）' : ''),
    )
  } catch (e) {
    error.value = e instanceof Error ? e.message : '导入失败'
  } finally {
    importing.value = false
  }
}
</script>

<style scoped>
.h-100 {
  height: 100%;
}

.backup-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
}
</style>
