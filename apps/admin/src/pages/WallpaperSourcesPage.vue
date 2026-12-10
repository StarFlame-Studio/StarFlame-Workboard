<template>
  <div>
    <AdminPageHeader title="在线随机壁纸图源" description="这里维护网页端设置 → 外观 → 背景「在线随机」页签里的图源，停用后网页端隐藏，删除后旧壁纸会显示「图源不可用」。">
      <template #actions>
        <v-btn color="primary" prepend-icon="mdi-plus" variant="flat" @click="openCreate">新增图源</v-btn>
        <v-btn icon="mdi-refresh" variant="text" @click="load" />
      </template>
    </AdminPageHeader>

    <v-alert v-if="error" class="mb-4" closable type="error" variant="tonal" @click:close="error = ''">{{ error }}</v-alert>

    <v-card class="admin-panel" variant="flat">
      <v-data-table :headers="headers" :items="items" :loading="loading" item-value="id">
        <template #loading>
          <SfTableSkeleton :cols="headers.length" :rows="5" />
        </template>
        <template #item.name="{ item }">
          <div class="font-weight-medium">{{ item.name }}</div>
          <div v-if="item.description" class="text-caption text-medium-emphasis">{{ item.description }}</div>
        </template>
        <template #item.url="{ item }">
          <a class="source-url" :href="item.url" rel="noreferrer" target="_blank">{{ item.url }}</a>
        </template>
        <template #item.enabled="{ item }">
          <v-switch
            :model-value="item.enabled"
            color="primary"
            density="compact"
            hide-details
            :loading="busyId === item.id"
            @update:model-value="(v) => toggle(item, Boolean(v))"
          />
        </template>
        <template #item.actions="{ item }">
          <v-btn icon="mdi-pencil-outline" size="small" variant="text" @click="openEdit(item)" />
          <v-btn color="error" icon="mdi-delete-outline" size="small" variant="text" @click="remove(item)" />
        </template>
        <template #no-data>
          <div class="py-8 text-center text-medium-emphasis">还没有图源，点右上角「新增图源」添加。</div>
        </template>
      </v-data-table>
    </v-card>

    <v-dialog v-model="dialog" max-width="560" persistent>
      <v-card>
        <v-card-title>{{ editing ? '编辑图源' : '新增图源' }}</v-card-title>
        <v-card-text>
          <v-text-field v-model="form.name" counter="40" label="名称" maxlength="40" variant="outlined" />
          <v-text-field v-model="form.url" label="图片链接（http/https）" placeholder="https://example.com/api.php?..." variant="outlined" />
          <v-text-field v-model="form.description" counter="120" label="说明（可选）" maxlength="120" variant="outlined" />
          <v-switch v-model="form.enabled" color="primary" density="compact" hide-details label="启用（网页端可见）" />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">取消</v-btn>
          <v-btn color="primary" :loading="saving" variant="flat" @click="submit">保存</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import AdminPageHeader from '@/components/AdminPageHeader.vue'
import SfTableSkeleton from '@/components/skeleton/SfTableSkeleton.vue'
import {
  createWallpaperSource,
  deleteWallpaperSource,
  listWallpaperSources,
  updateWallpaperSource,
  type AdminWallpaperSource,
} from '@/lib/wallpaperSourcesApi'

const headers = [
  { title: '名称', key: 'name' },
  { title: '图片链接', key: 'url', width: '42%' },
  { title: '启用', key: 'enabled', width: 90, sortable: false },
  { title: '', key: 'actions', width: 110, sortable: false },
]

const items = ref<AdminWallpaperSource[]>([])
const loading = ref(false)
const saving = ref(false)
const busyId = ref('')
const error = ref('')
const dialog = ref(false)
const editing = ref<AdminWallpaperSource | null>(null)
const form = reactive({ name: '', url: '', description: '', enabled: true })

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    items.value = (await listWallpaperSources()).items
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载失败'
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  editing.value = null
  Object.assign(form, { name: '', url: '', description: '', enabled: true })
  dialog.value = true
}

function openEdit(item: AdminWallpaperSource): void {
  editing.value = item
  Object.assign(form, { name: item.name, url: item.url, description: item.description, enabled: item.enabled })
  dialog.value = true
}

async function submit(): Promise<void> {
  if (!form.name.trim() || !/^https?:\/\//i.test(form.url.trim())) {
    error.value = '请填写名称与 http(s) 图片链接'
    return
  }
  saving.value = true
  try {
    const payload = { name: form.name.trim(), url: form.url.trim(), description: form.description.trim(), enabled: form.enabled }
    items.value = editing.value
      ? (await updateWallpaperSource(editing.value.id, payload)).items
      : (await createWallpaperSource(payload)).items
    dialog.value = false
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存失败'
  } finally {
    saving.value = false
  }
}

async function toggle(item: AdminWallpaperSource, enabled: boolean): Promise<void> {
  busyId.value = item.id
  try {
    items.value = (await updateWallpaperSource(item.id, { enabled })).items
  } catch (err) {
    error.value = err instanceof Error ? err.message : '切换失败'
  } finally {
    busyId.value = ''
  }
}

async function remove(item: AdminWallpaperSource): Promise<void> {
  if (!window.confirm('删除图源「' + item.name + '」？已使用该图源的壁纸会显示为不可用。')) return
  try {
    items.value = (await deleteWallpaperSource(item.id)).items
  } catch (err) {
    error.value = err instanceof Error ? err.message : '删除失败'
  }
}

onMounted(load)
</script>

<style scoped>
.source-url {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: inherit;
  opacity: 0.78;
  text-decoration: underline;
}
</style>
