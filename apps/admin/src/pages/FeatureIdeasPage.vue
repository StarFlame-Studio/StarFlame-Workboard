<template>
  <div>
    <v-card class="pa-4" variant="flat">
      <div class="list-toolbar">
        <div class="text-subtitle-1 font-weight-bold">功能投票墙</div>
        <v-chip v-if="pending > 0" class="ml-3" color="warning" size="small" variant="flat">
          {{ pending }} 条待审核
        </v-chip>
        <v-spacer />
        <v-select
          v-model="filter"
          :items="filterOptions"
          class="mr-3"
          density="compact"
          hide-details
          style="max-width: 150px"
          variant="outlined"
        />
        <v-btn class="mr-2" icon="mdi-refresh" variant="text" @click="load" />
        <v-btn color="primary" prepend-icon="mdi-plus" variant="flat" @click="openCreate">新建条目</v-btn>
      </div>

      <p class="hint">
        这里配置的功能会出现在网页端「设置 → 功能投票」里，各班级投票，按票数排序。「下架」只是隐藏，票数会保留；
        各班在网页端提交的建议会先进入「待审核」，点 ✓ 上架后才出现在投票墙。
      </p>

      <v-data-table :headers="headers" :items="filteredItems" :loading="loading" item-value="id" @click:row="openEdit">
        <template #loading>
          <SfTableSkeleton :cols="headers.length" :rows="6" />
        </template>
        <template #item.title="{ item }">
          <span class="font-weight-medium">{{ item.title }}</span>
          <div v-if="item.description" class="cell-sub clamp">{{ item.description }}</div>
        </template>
        <template #item.source="{ item }">
          <v-chip
            v-if="item.source === 'app'"
            color="info"
            prepend-icon="mdi-account-edit-outline"
            size="small"
            variant="tonal"
          >
            {{ item.submitterName || '班级建议' }}
          </v-chip>
          <span v-else class="text-medium-emphasis">后台</span>
        </template>
        <template #item.type="{ item }">
          <v-chip :color="item.type === 'improvement' ? 'info' : 'success'" size="small" variant="flat">
            {{ FEATURE_IDEA_TYPE_LABELS[item.type] }}
          </v-chip>
        </template>
        <template #item.status="{ item }">
          <v-chip :color="statusColor(item.status)" size="small" variant="tonal">
            {{ FEATURE_IDEA_STATUS_LABELS[item.status] }}
          </v-chip>
        </template>
        <template #item.targetVersion="{ item }">
          <span>{{ item.targetVersion ? 'v' + item.targetVersion : '—' }}</span>
        </template>
        <template #item.votes="{ item }">
          <span class="font-weight-bold">{{ item.votes }}</span>
        </template>
        <template #item.visible="{ item }">
          <v-chip v-if="item.pendingReview" color="warning" size="small" variant="flat">待审核</v-chip>
          <v-chip v-else :color="item.visible ? 'success' : 'default'" size="small" variant="tonal">
            {{ item.visible ? '已上架' : '已下架' }}
          </v-chip>
        </template>
        <template #item.actions="{ item }">
          <div class="row-actions">
            <v-btn
              v-if="!item.visible"
              color="success"
              icon="mdi-check-circle-outline"
              size="small"
              title="审核上架"
              variant="text"
              @click.stop="setVisible(item, true)"
            />
            <v-btn
              v-else
              icon="mdi-eye-off-outline"
              size="small"
              title="下架"
              variant="text"
              @click.stop="setVisible(item, false)"
            />
            <v-btn icon="mdi-pencil" size="small" title="编辑" variant="text" @click.stop="openEdit({}, { item })" />
            <v-btn icon="mdi-delete-outline" size="small" title="删除" variant="text" @click.stop="confirmDelete(item)" />
          </div>
        </template>
        <template #no-data>
          <div class="py-8 text-medium-emphasis">还没有条目，点右上角「新建条目」开始配置</div>
        </template>
      </v-data-table>
    </v-card>

    <v-dialog v-model="dialog" max-width="600">
      <v-card>
        <v-card-title>{{ editing ? '编辑条目' : '新建条目' }}</v-card-title>
        <v-card-text>
          <v-text-field v-model="form.title" counter="120" label="功能名称" maxlength="120" variant="outlined" />
          <v-textarea
            v-model="form.description"
            auto-grow
            counter="1000"
            label="功能说明（可留空）"
            maxlength="1000"
            rows="3"
            variant="outlined"
          />
          <div class="form-row">
            <v-select v-model="form.type" :items="typeOptions" label="类型" variant="outlined" />
            <v-select v-model="form.status" :items="statusOptions" label="状态" variant="outlined" />
          </div>
          <div class="form-row">
            <v-text-field
              v-model="form.targetVersion"
              hint="例如 1.4.0，可留空"
              label="预计上线版本"
              maxlength="32"
              persistent-hint
              variant="outlined"
            />
            <div class="visible-field">
              <v-switch v-model="form.visible" color="primary" hide-details inset label="在投票墙展示" />
            </div>
          </div>
          <v-alert v-if="error" class="mt-2" density="compact" type="error" variant="tonal">{{ error }}</v-alert>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">取消</v-btn>
          <v-btn :disabled="saving || form.title.trim() === ''" :loading="saving" color="primary" variant="flat" @click="save">
            保存
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="deleteDialog" max-width="420">
      <v-card>
        <v-card-title>删除条目</v-card-title>
        <v-card-text>
          确定删除「{{ deleting?.title }}」吗？该项已有的 {{ deleting?.votes ?? 0 }} 票会一并清除，且无法恢复。
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="deleteDialog = false">取消</v-btn>
          <v-btn :loading="saving" color="error" variant="flat" @click="remove">删除</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack.show" :color="snack.color" timeout="2400">{{ snack.text }}</v-snackbar>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  FEATURE_IDEA_STATUS_LABELS,
  FEATURE_IDEA_TYPE_LABELS,
  type FeatureIdeaStatus,
  type FeatureIdeaType,
} from '@starflame/shared'
import { deleteData, getData, patchData, postData } from '@/lib/api'
import SfTableSkeleton from '@/components/skeleton/SfTableSkeleton.vue'

interface IdeaRow {
  id: string
  title: string
  description: string | null
  type: FeatureIdeaType
  status: FeatureIdeaStatus
  targetVersion: string | null
  visible: boolean
  source: 'admin' | 'app'
  submitterName: string | null
  pendingReview: boolean
  votes: number
  createdAt: string
  updatedAt: string
}

const headers = [
  { title: '功能', key: 'title' },
  { title: '来源', key: 'source', width: 132 },
  { title: '类型', key: 'type', width: 96 },
  { title: '状态', key: 'status', width: 96 },
  { title: '预计版本', key: 'targetVersion', width: 104 },
  { title: '票数', key: 'votes', width: 72 },
  { title: '展示', key: 'visible', width: 96 },
  { title: '', key: 'actions', width: 104, sortable: false },
]

const typeOptions = (Object.keys(FEATURE_IDEA_TYPE_LABELS) as FeatureIdeaType[]).map((value) => ({
  value,
  title: FEATURE_IDEA_TYPE_LABELS[value],
}))
const statusOptions = (Object.keys(FEATURE_IDEA_STATUS_LABELS) as FeatureIdeaStatus[]).map((value) => ({
  value,
  title: FEATURE_IDEA_STATUS_LABELS[value],
}))

type Filter = 'all' | 'pending' | 'visible'
const filterOptions = [
  { value: 'all', title: '全部' },
  { value: 'pending', title: '待审核' },
  { value: 'visible', title: '已上架' },
]

const items = ref<IdeaRow[]>([])
const pending = ref(0)
const filter = ref<Filter>('all')
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const dialog = ref(false)
const deleteDialog = ref(false)
const editing = ref<IdeaRow | null>(null)
const deleting = ref<IdeaRow | null>(null)

const form = reactive<{
  title: string
  description: string
  type: FeatureIdeaType
  status: FeatureIdeaStatus
  targetVersion: string
  visible: boolean
}>({ title: '', description: '', type: 'feature', status: 'planning', targetVersion: '', visible: true })

const snack = reactive<{ show: boolean; text: string; color: string }>({ show: false, text: '', color: 'success' })

function statusColor(status: FeatureIdeaStatus): string {
  if (status === 'developing') return 'success'
  if (status === 'planned') return 'primary'
  return 'warning'
}

function toast(text: string, color = 'success'): void {
  snack.text = text
  snack.color = color
  snack.show = true
}

const filteredItems = computed(() => {
  if (filter.value === 'pending') return items.value.filter((item) => item.pendingReview)
  if (filter.value === 'visible') return items.value.filter((item) => item.visible)
  return items.value
})

/** 审核上架 / 下架：只改 visible，不动票数与排序 */
async function setVisible(row: IdeaRow, visible: boolean): Promise<void> {
  try {
    await patchData(`/admin/feature-ideas/${row.id}`, { visible })
    toast(visible ? '已上架到投票墙' : '已下架，票数保留')
    void load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '操作失败', 'error')
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const data = await getData<{ items: IdeaRow[]; pending?: number }>('/admin/feature-ideas')
    items.value = data.items
    pending.value = data.pending ?? data.items.filter((item) => item.pendingReview).length
  } catch (e) {
    toast(e instanceof Error ? e.message : '加载失败', 'error')
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  editing.value = null
  error.value = ''
  Object.assign(form, { title: '', description: '', type: 'feature', status: 'planning', targetVersion: '', visible: true })
  dialog.value = true
}

function openEdit(_event: unknown, context: { item: IdeaRow }): void {
  const row = context.item
  editing.value = row
  error.value = ''
  Object.assign(form, {
    title: row.title,
    description: row.description ?? '',
    type: row.type,
    status: row.status,
    targetVersion: row.targetVersion ?? '',
    visible: row.visible,
  })
  dialog.value = true
}

async function save(): Promise<void> {
  if (form.title.trim() === '') return
  saving.value = true
  error.value = ''
  const payload = {
    title: form.title.trim(),
    description: form.description.trim() || null,
    type: form.type,
    status: form.status,
    targetVersion: form.targetVersion.trim() || null,
    visible: form.visible,
  }
  try {
    if (editing.value) await patchData(`/admin/feature-ideas/${editing.value.id}`, payload)
    else await postData('/admin/feature-ideas', payload)
    dialog.value = false
    toast(editing.value ? '已保存' : '已创建')
    void load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败'
  } finally {
    saving.value = false
  }
}

function confirmDelete(row: IdeaRow): void {
  deleting.value = row
  deleteDialog.value = true
}

async function remove(): Promise<void> {
  if (!deleting.value) return
  saving.value = true
  try {
    await deleteData(`/admin/feature-ideas/${deleting.value.id}`)
    deleteDialog.value = false
    toast('已删除')
    void load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'error')
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<style scoped>
.hint {
  margin: 0 0 12px;
  font-size: 0.8rem;
  line-height: 1.6;
  color: rgba(var(--v-theme-on-surface), 0.6);
}

.cell-sub {
  font-size: 0.72rem;
  color: rgba(var(--v-theme-on-surface), 0.55);
}

.clamp {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
  max-width: 420px;
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-wrap: nowrap;
}

.form-row {
  display: flex;
  gap: 12px;
}

.form-row > * {
  flex: 1;
}

.visible-field {
  display: flex;
  align-items: center;
}
</style>
