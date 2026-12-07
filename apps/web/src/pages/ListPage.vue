<template>
  <FeaturePage
    title="学生名单"
    description="按班级或小组维护名单，支持逐个添加和批量导入。"
    icon="mdi-account-multiple-outline"
    @back="go('board')"
  >
    <template #actions>
      <v-btn color="primary" prepend-icon="mdi-upload" variant="flat" @click="importOpen = true">批量导入学生</v-btn>
    </template>

    <div class="roster-layout">
      <section class="roster-panel" aria-labelledby="lists-title">
        <header class="roster-heading">
          <h2 id="lists-title">名单列表</h2>
          <span v-if="lists.length">{{ lists.length }} 个名单</span>
        </header>
        <list-skeleton v-if="loading && !lists.length" :rows="2" />
        <p v-else-if="!lists.length" class="roster-empty">还没有名单，请先创建一个。</p>
        <ul v-else class="roster-lists">
          <li v-for="list in lists" :key="list.id || 'default'" :class="{ 'is-selected': list.id === activeListId }">
            <button class="roster-choice" type="button" :aria-pressed="list.id === activeListId" @click="selectList(list.id)">
              <span>{{ list.name }}</span>
              <small>{{ list.studentCount }} 人</small>
            </button>
            <v-btn v-if="list.id" :aria-label="'重命名' + list.name" icon="mdi-pencil" title="重命名" variant="text" @click="startRename(list)" />
            <v-btn v-if="list.id" :aria-label="'删除' + list.name" color="error" icon="mdi-delete" title="删除名单" variant="text" @click="confirmDeleteList(list)" />
          </li>
        </ul>
        <form class="roster-create" @submit.prevent="createList">
          <v-text-field v-model="newListName" density="compact" hide-details label="新名单名称" variant="outlined" />
          <v-btn :disabled="!newListName.trim()" type="submit" variant="tonal">创建名单</v-btn>
        </form>
      </section>

      <section class="roster-panel" aria-labelledby="students-title" :aria-busy="loading">
        <header class="roster-heading">
          <h2 id="students-title">{{ activeListName }}</h2>
          <span v-if="!loading">{{ students.length }} 位学生</span>
        </header>
        <form class="student-form" @submit.prevent="addStudent">
          <v-text-field v-model="newName" density="compact" hide-details label="学生姓名" variant="outlined" />
          <v-text-field v-model="newNo" density="compact" hide-details label="学号（可选）" variant="outlined" />
          <v-btn :disabled="!newName.trim()" :loading="adding" color="primary" type="submit" variant="flat">添加学生</v-btn>
        </form>
        <list-skeleton v-if="loading" :rows="6" avatar chip />
        <div v-else-if="!students.length" class="roster-empty student-empty">
          <v-icon aria-hidden="true" icon="mdi-account-off-outline" size="30" />
          <strong>这个名单还没有学生</strong>
          <span>在上方添加一位学生，或批量导入名单。</span>
        </div>
        <div v-else class="student-chips">
          <v-chip
            v-for="student in students"
            :key="student.id"
            :close-label="'移除' + student.name"
            closable
            variant="tonal"
            @click:close="removeStudent(student)"
          >
            {{ student.name }}<span v-if="student.studentNo" class="text-caption ml-1">({{ student.studentNo }})</span>
          </v-chip>
        </div>
      </section>
    </div>

  <v-dialog v-model="renameOpen" max-width="420">
    <v-card>
      <v-card-title>重命名列表</v-card-title>
      <v-card-text><v-text-field v-model="renameText" label="列表名称" /></v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="renameOpen = false">取消</v-btn>
        <v-btn color="primary" :disabled="!renameText.trim()" variant="elevated" @click="doRename">确定</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-dialog v-model="importOpen" max-width="520">
    <v-card>
      <v-card-title>批量导入</v-card-title>
      <v-card-subtitle>每行一个姓名，最多 200 人</v-card-subtitle>
      <v-card-text><v-textarea v-model="importText" label="学生姓名" placeholder="张三&#10;李四" rows="7" variant="outlined" /></v-card-text>
      <v-card-actions>
        <v-btn variant="text" @click="importOpen = false">取消</v-btn>
        <v-spacer />
        <v-btn :loading="importing" color="primary" variant="elevated" @click="doImport">导入</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <v-snackbar v-model="snack.show" :color="snack.color" timeout="2400">{{ snack.text }}</v-snackbar>
  </FeaturePage>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import type { StudentItem } from '@starflame/shared'
import { deleteData, getData, patchData, postData } from '@/lib/api'
import { navigate, type PageName } from '@/lib/nav'
import ListSkeleton from '@/components/skeleton/ListSkeleton.vue'
import FeaturePage from '@/components/FeaturePage.vue'

function go(page: PageName): void {
  navigate(page)
}

interface ListItem {
  id: string
  name: string
  isDefault: boolean
  studentCount: number
}

const lists = ref<ListItem[]>([])
const students = ref<StudentItem[]>([])
const activeListId = ref('')
// 首屏即显示骨架：loadLists 也要等网络，先占位避免闪出「暂无列表」
const loading = ref(true)
const adding = ref(false)
const importing = ref(false)
const newListName = ref('')
const newName = ref('')
const newNo = ref('')
const importOpen = ref(false)
const importText = ref('')
const renameOpen = ref(false)
const renameText = ref('')
const renamingId = ref('')
const snack = reactive({ show: false, text: '', color: 'success' })

const activeListName = computed(() => lists.value.find((item) => item.id === activeListId.value)?.name ?? '默认名单')

function notify(text: string, color = 'success'): void {
  snack.text = text
  snack.color = color
  snack.show = true
}

async function loadLists(): Promise<void> {
  try {
    const result = await getData<{ items: ListItem[] }>('/board/lists')
    lists.value = result.items
    if (lists.value.length > 0 && !lists.value.some((item) => item.id === activeListId.value)) {
      activeListId.value = lists.value[0]?.id ?? ''
    }
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载失败', 'error')
  }
}

async function loadStudents(): Promise<void> {
  loading.value = true
  try {
    const result = await getData<{ items: StudentItem[] }>('/board/students', {
      listId: activeListId.value || undefined,
    })
    students.value = result.items
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载失败', 'error')
  } finally {
    loading.value = false
  }
}

async function selectList(id: string): Promise<void> {
  activeListId.value = id
  await loadStudents()
}

async function createList(): Promise<void> {
  const name = newListName.value.trim()
  if (!name) return
  try {
    await postData('/board/lists', { name })
    newListName.value = ''
    await loadLists()
    notify('已创建列表')
  } catch (error) {
    notify(error instanceof Error ? error.message : '创建失败', 'error')
  }
}

function startRename(list: ListItem): void {
  renamingId.value = list.id
  renameText.value = list.name
  renameOpen.value = true
}

async function doRename(): Promise<void> {
  const name = renameText.value.trim()
  if (!name) return
  try {
    if (renamingId.value) {
      await patchData('/board/lists/' + renamingId.value, { name })
    } else {
      notify('默认名单不支持重命名', 'warning')
      renameOpen.value = false
      return
    }
    renameOpen.value = false
    await loadLists()
    notify('已重命名')
  } catch (error) {
    notify(error instanceof Error ? error.message : '重命名失败', 'error')
  }
}

async function confirmDeleteList(list: ListItem): Promise<void> {
  if (!list.id) return
  if (!window.confirm('确定删除列表「' + list.name + '」吗？名单里的学生会移到默认名单。')) return
  try {
    await deleteData('/board/lists/' + list.id)
    await loadLists()
    await loadStudents()
    notify('已删除')
  } catch (error) {
    notify(error instanceof Error ? error.message : '删除失败', 'error')
  }
}

async function addStudent(): Promise<void> {
  const name = newName.value.trim()
  if (!name || adding.value) return
  adding.value = true
  try {
    await postData('/board/students', {
      name,
      studentNo: newNo.value.trim() || null,
      listId: activeListId.value || null,
    })
    newName.value = ''
    newNo.value = ''
    await loadStudents()
    await loadLists()
    notify('已添加')
  } catch (error) {
    notify(error instanceof Error ? error.message : '添加失败', 'error')
  } finally {
    adding.value = false
  }
}

async function removeStudent(student: StudentItem): Promise<void> {
  try {
    await patchData('/board/students/' + student.id, { status: 'left' })
    students.value = students.value.filter((item) => item.id !== student.id)
    await loadLists()
    notify('已移出名单')
  } catch (error) {
    notify(error instanceof Error ? error.message : '操作失败', 'error')
  }
}

async function doImport(): Promise<void> {
  const text = importText.value.trim()
  if (!text || importing.value) return
  importing.value = true
  try {
    const names = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 200)
    for (const name of names) {
      await postData('/board/students', { name, listId: activeListId.value || null })
    }
    importOpen.value = false
    importText.value = ''
    await loadStudents()
    await loadLists()
    notify('已导入 ' + names.length + ' 人')
  } catch (error) {
    notify(error instanceof Error ? error.message : '导入失败', 'error')
  } finally {
    importing.value = false
  }
}

onMounted(async () => {
  await loadLists()
  await loadStudents()
})
</script>

<style scoped>
.roster-layout { display: grid; grid-template-columns: minmax(250px, 0.88fr) minmax(0, 1.55fr); gap: 16px; align-items: start; }
.roster-panel { min-width: 0; padding: clamp(14px, 3vw, 22px); border: 1px solid var(--border-strong); border-radius: var(--r-lg); background: var(--bg-card); }
.roster-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 12px; margin-bottom: 14px; }
.roster-heading h2 { min-width: 0; overflow-wrap: anywhere; font-size: var(--fs-xl); }
.roster-heading span, .roster-empty { color: var(--text-2); font-size: var(--fs-md); }
.roster-lists { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.roster-lists li { display: flex; align-items: center; gap: 2px; padding-inline-end: 4px; border: 1px solid var(--border); border-radius: var(--r-xs); }
.roster-lists li.is-selected { border-color: color-mix(in srgb, var(--brand-2) 42%, var(--border-strong)); background: var(--brand-soft); }
.roster-choice { display: grid; flex: 1; gap: 3px; min-width: 0; padding: 8px 10px; border-radius: var(--r-xs); color: var(--text-1); text-align: start; cursor: pointer; }
.roster-choice:hover { background: var(--bg-hover); }
.roster-choice:focus-visible { outline: 2px solid var(--brand-2); outline-offset: -2px; }
.roster-choice span { overflow-wrap: anywhere; font-weight: 650; }
.roster-choice small { color: var(--text-2); }
.roster-lists .v-btn { width: 40px; height: 44px; }
.roster-create, .student-form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.roster-create { margin-top: 14px; }
.student-form { grid-template-columns: repeat(2, minmax(0, 1fr)) auto; margin-bottom: 16px; }
.roster-create .v-btn, .student-form .v-btn { min-height: 44px; }
.student-empty { display: grid; justify-items: center; gap: 6px; padding: 24px 14px; border: 1px dashed var(--border-strong); border-radius: var(--r-sm); background: var(--bg-card-sub); text-align: center; }
.student-empty strong { color: var(--text-1); }
.student-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.student-chips :deep(.v-chip) { max-width: 100%; }
.student-chips :deep(.v-chip__content) { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
@media (max-width: 760px) { .roster-layout { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 480px) { .student-form { grid-template-columns: repeat(2, minmax(0, 1fr)); } .student-form .v-btn { grid-column: 1 / -1; justify-self: start; } }
</style>
