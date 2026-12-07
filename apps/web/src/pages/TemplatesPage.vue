<template>
  <FeaturePage
    title="作业模板设置"
    description="配置作业编辑弹窗中的课本、页码和快捷操作。"
    icon="mdi-book-open-variant"
    @back="go('board')"
  >
    <template #actions>
      <v-btn :disabled="loading" :loading="saving" color="primary" prepend-icon="mdi-content-save" variant="flat" @click="save">保存模板</v-btn>
    </template>

    <form-skeleton v-if="loading" :rows-per-section="2" :sections="3" />
    <template v-else>
      <div class="template-guide">
        <v-icon aria-hidden="true" icon="mdi-information-outline" size="20" />
        <p>选中课本后会展开页码；再点页码，即可插入「课本 页码」。可先填充示例，再按需要调整；更改需手动保存。</p>
        <v-btn prepend-icon="mdi-auto-fix" variant="tonal" @click="fillSample">填充示例</v-btn>
      </div>

      <section class="template-panel" aria-labelledby="template-actions">
        <header class="template-section">
          <div><h2 id="template-actions">快捷操作</h2><p>为作业编辑弹窗设置常用按钮。</p></div>
        </header>
        <v-text-field
          v-model="actionsText"
          density="comfortable"
          hint="用逗号分隔，例如：导完,下一课,不交"
          label="快捷操作文本"
          persistent-hint
          placeholder="导完,下一课,不交,明天交,今晚交,下周交"
          variant="outlined"
        />
      </section>

      <section class="template-panel" aria-labelledby="subject-books-title">
        <header class="template-section">
          <div><h2 id="subject-books-title">分科目课本</h2><p>仅在编辑该科目的作业时显示。</p></div>
          <div class="template-controls">
            <v-select v-model="currentSubject" density="compact" hide-details :items="subjectOptions" label="科目" variant="outlined" />
            <v-btn prepend-icon="mdi-plus" variant="tonal" @click="addBook(subjectBooks)">添加课本</v-btn>
          </div>
        </header>
        <p v-if="!subjectBooks.length" class="template-empty">当前科目还没有课本。</p>
        <div v-for="(book, index) in subjectBooks" :key="index" class="book-row">
          <v-text-field v-model="book.name" density="compact" hide-details label="课本名" variant="outlined" />
          <v-text-field v-model="book.pagesText" density="compact" hide-details label="页码" placeholder="例如 1-10, 15" variant="outlined" />
          <v-btn :aria-label="'删除课本 ' + (book.name || index + 1)" color="error" icon="mdi-delete" variant="text" @click="subjectBooks.splice(index, 1)" />
          <p>将生成 {{ parsePages(book.pagesText).length }} 个页码按钮</p>
        </div>
      </section>

      <section class="template-panel" aria-labelledby="common-books-title">
        <header class="template-section">
          <div><h2 id="common-books-title">通用课本</h2><p>在所有科目的作业编辑弹窗中显示。</p></div>
          <v-btn prepend-icon="mdi-plus" variant="tonal" @click="addBook(commonBooks)">添加课本</v-btn>
        </header>
        <p v-if="!commonBooks.length" class="template-empty">还没有通用课本。</p>
        <div v-for="(book, index) in commonBooks" :key="index" class="book-row">
          <v-text-field v-model="book.name" density="compact" hide-details label="课本名" variant="outlined" />
          <v-text-field v-model="book.pagesText" density="compact" hide-details label="页码" placeholder="例如 1-10, 15" variant="outlined" />
          <v-btn :aria-label="'删除课本 ' + (book.name || index + 1)" color="error" icon="mdi-delete" variant="text" @click="commonBooks.splice(index, 1)" />
          <p>将生成 {{ parsePages(book.pagesText).length }} 个页码按钮</p>
        </div>
      </section>

      <section class="template-panel" aria-labelledby="template-prompts">
        <header class="template-section">
          <div><h2 id="template-prompts">保存提示语</h2><p>分别设置自动保存和手动保存时显示的说明。</p></div>
        </header>
        <div class="prompt-fields">
          <v-text-field v-model="autoSaveText" density="comfortable" hide-details label="自动保存时的提示" variant="outlined" />
          <v-text-field v-model="manualSaveText" density="comfortable" hide-details label="手动保存时的提示" variant="outlined" />
        </div>
      </section>
    </template>
    <v-snackbar v-model="snack.show" :color="snack.color" timeout="2400">{{ snack.text }}</v-snackbar>
  </FeaturePage>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { getData } from '@/lib/api'
import { mergeLocalSettings, saveSettingsPatch } from '@/lib/settingsWrite'
import { navigate, type PageName } from '@/lib/nav'
import FormSkeleton from '@/components/skeleton/FormSkeleton.vue'
import FeaturePage from '@/components/FeaturePage.vue'

function go(page: PageName): void {
  navigate(page)
}

interface BookRow {
  name: string
  pagesText: string
}

interface TemplateState {
  subjects?: Record<string, { books?: Record<string, string[]> }>
  commonSubject?: { books?: Record<string, string[]> }
  actions?: string[]
}

const subjects = ref<Array<{ id: string; name: string; code: string }>>([])
const currentSubject = ref('语文')
const actionsText = ref('导完,下一课,不交,明天交,今晚交,下周交')
const autoSaveText = ref('内容会自动保存，关闭对话框即生效')
const manualSaveText = ref('修改后请点击保存')
const saving = ref(false)
const loading = ref(true)
const snack = reactive({ show: false, text: '', color: 'success' })

const subjectBooks = reactive<BookRow[]>([])
const commonBooks = reactive<BookRow[]>([])
const perSubject = reactive<Record<string, BookRow[]>>({})

const subjectOptions = computed(() => subjects.value.map((item) => item.name))

function parsePages(text: string): string[] {
  const result: string[] = []
  const parts = (text || '').split(/[,，\s]+/).filter(Boolean)
  for (const part of parts) {
    const range = part.match(/^(\d+)\s*[-~]\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start < 100) {
        for (let i = start; i <= end; i += 1) result.push('P' + i)
        continue
      }
    }
    if (/^P\d+$/i.test(part)) result.push(part.toUpperCase())
    else if (/^\d+$/.test(part)) result.push('P' + part)
  }
  return Array.from(new Set(result))
}

function syncSubjectBooks(): void {
  const list = perSubject[currentSubject.value]
  subjectBooks.splice(0, subjectBooks.length, ...(list ? list.map((item) => ({ ...item })) : []))
}

watch(currentSubject, () => {
  syncSubjectBooks()
})

watch(
  subjectBooks,
  () => {
    perSubject[currentSubject.value] = subjectBooks.map((item) => ({ ...item }))
  },
  { deep: true },
)

function addBook(list: BookRow[]): void {
  list.push({ name: '', pagesText: '' })
}

function notify(text: string, color = 'success'): void {
  snack.text = text
  snack.color = color
  snack.show = true
}

function fillSample(): void {
  const sample: Record<string, BookRow[]> = {
    语文: [{ name: '书', pagesText: '1-10' }, { name: '复习', pagesText: '1-5' }],
    数学: [{ name: '试卷', pagesText: '1-3' }, { name: '练习', pagesText: '1-10' }],
    英语: [{ name: '书', pagesText: '1-10' }, { name: '同步练习', pagesText: '1-8' }],
  }
  for (const [subject, books] of Object.entries(sample)) {
    perSubject[subject] = books.map((item) => ({ ...item }))
  }
  if (!perSubject[currentSubject.value]) perSubject[currentSubject.value] = []
  commonBooks.splice(0, commonBooks.length, { name: '同步练习', pagesText: '1-8' })
  syncSubjectBooks()
  actionsText.value = '导完,下一课,不交,明天交,今晚交,下周交'
  notify('已填充示例，记得点保存')
}

async function load(): Promise<void> {
  try {
    const [boardResult, meResult] = await Promise.all([
      getData<{ subjects: Array<{ id: string; name: string; code: string }> }>('/board/bootstrap'),
      getData<{ settings: Record<string, unknown> }>('/device/me'),
    ])
    subjects.value = boardResult.subjects
    currentSubject.value = boardResult.subjects[0]?.name ?? '语文'

    const settings = mergeLocalSettings(meResult.settings)
    const tpl = (settings.homeworkTemplate ?? null) as TemplateState | null
    if (tpl) {
      if (tpl.actions?.length) actionsText.value = tpl.actions.join(',')
      if (typeof tpl.subjects === 'object' && tpl.subjects) {
        for (const [subject, value] of Object.entries(tpl.subjects)) {
          const books = value?.books ?? {}
          perSubject[subject] = Object.entries(books).map(([name, pages]) => ({
            name,
            pagesText: pages.map((p) => p.replace(/^P/i, '')).join(','),
          }))
        }
      }
      const common = tpl.commonSubject?.books ?? {}
      commonBooks.splice(
        0,
        commonBooks.length,
        ...Object.entries(common).map(([name, pages]) => ({
          name,
          pagesText: pages.map((p) => p.replace(/^P/i, '')).join(','),
        })),
      )
    }
    // 新键优先，旧的扁平键作兼容兜底
    const autoText = settings['edit.autoSavePromptText'] ?? settings.autoSavePromptText
    if (typeof autoText === 'string' && autoText) autoSaveText.value = autoText
    const manualText = settings['edit.manualSavePromptText'] ?? settings.manualSavePromptText
    if (typeof manualText === 'string' && manualText) manualSaveText.value = manualText
    syncSubjectBooks()
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载失败', 'error')
  } finally {
    loading.value = false
  }
}

async function save(): Promise<void> {
  if (saving.value) return
  saving.value = true
  try {
    perSubject[currentSubject.value] = subjectBooks.map((item) => ({ ...item }))

    const subjectsOut: Record<string, { books: Record<string, string[]> }> = {}
    for (const [subject, books] of Object.entries(perSubject)) {
      const map: Record<string, string[]> = {}
      for (const book of books) {
        const name = book.name.trim()
        if (!name) continue
        const pages = parsePages(book.pagesText)
        if (pages.length > 0) map[name] = pages
      }
      if (Object.keys(map).length > 0) subjectsOut[subject] = { books: map }
    }

    const commonMap: Record<string, string[]> = {}
    for (const book of commonBooks) {
      const name = book.name.trim()
      if (!name) continue
      const pages = parsePages(book.pagesText)
      if (pages.length > 0) commonMap[name] = pages
    }

    const savedToCloud = await saveSettingsPatch({
      homeworkTemplate: {
        subjects: subjectsOut,
        commonSubject: { books: commonMap },
        actions: actionsText.value.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
      },
      'edit.autoSavePromptText': autoSaveText.value,
      'edit.manualSavePromptText': manualSaveText.value,
    })
    notify(savedToCloud ? '已保存' : '已保存在本机（只有一体机会同步到班级云端）')
  } catch (error) {
    notify(error instanceof Error ? error.message : '保存失败', 'error')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.template-guide { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--border-strong); border-radius: var(--r-sm); background: var(--bg-card-sub); color: var(--text-2); font-size: var(--fs-md); line-height: 1.55; }
.template-guide .v-btn, .template-section .v-btn { min-height: 44px; }
.template-panel { min-width: 0; padding: clamp(14px, 3vw, 22px); border: 1px solid var(--border-strong); border-radius: var(--r-lg); background: var(--bg-card); }
.template-section { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.template-section h2 { font-size: var(--fs-xl); }
.template-section p { margin-top: 3px; color: var(--text-2); font-size: var(--fs-md); }
.template-controls { display: grid; grid-template-columns: minmax(110px, 172px) auto; gap: 8px; align-items: center; }
.template-empty { padding: 14px; border: 1px dashed var(--border-strong); border-radius: var(--r-xs); background: var(--bg-card-sub); color: var(--text-2); font-size: var(--fs-md); text-align: center; }
.book-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) auto; gap: 6px 10px; align-items: center; padding: 10px; border: 1px solid var(--border); border-radius: var(--r-xs); background: var(--bg-card-sub); }
.book-row + .book-row { margin-top: 8px; }
.book-row .v-btn { width: 40px; height: 44px; }
.book-row p { grid-column: 1 / -1; color: var(--text-2); font-size: var(--fs-xs); }
.prompt-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 560px) {
  .template-guide { grid-template-columns: auto minmax(0, 1fr); align-items: start; }
  .template-guide .v-btn { grid-column: 2; justify-self: start; }
  .template-controls { grid-template-columns: minmax(0, 1fr) auto; width: 100%; }
  .prompt-fields { grid-template-columns: minmax(0, 1fr); }
  .book-row { grid-template-columns: minmax(0, 1fr) auto; }
  .book-row .v-btn { grid-area: 1 / 2 / 3 / 3; }
}
</style>
