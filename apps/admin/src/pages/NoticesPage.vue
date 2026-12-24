<template>
  <div>
    <AdminPageHeader title="通知管理" description="跨班级查看通知，群发同一份内容，或给每个班级发送不同的通知。">
      <template #actions>
        <v-btn prepend-icon="mdi-refresh" variant="tonal" :loading="loading" @click="load">刷新通知</v-btn>
      </template>
    </AdminPageHeader>

    <v-card class="admin-panel pa-4" variant="flat">
      <v-tabs v-model="tab" aria-label="通知管理方式" class="notice-tabs mb-4" color="primary" density="comfortable" show-arrows>
        <v-tab value="list">通知列表</v-tab>
        <v-tab value="broadcast">群发通知</v-tab>
        <v-tab value="batch">批量发送</v-tab>
        <v-tab v-if="isOwner" value="global">全局公告</v-tab>
      </v-tabs>

      <!-- 列表 -->
      <div v-show="tab === 'list'">
        <div class="notice-filters">
          <v-text-field
            v-model="keyword"
            density="compact"
            hide-details
            label="搜索标题 / 内容 / 班级"
            prepend-inner-icon="mdi-magnify"
            variant="outlined"
            @update:model-value="onFilterChange"
          />
          <v-select
            v-model="filterClassId"
            :items="classOptions"
            clearable
            density="compact"
            hide-details
            item-title="name"
            item-value="id"
            label="按班级筛选"
            variant="outlined"
            @update:model-value="onFilterChange"
          />
        </div>

        <div v-if="selected.length" class="bulk-bar">
          <v-icon icon="mdi-checkbox-multiple-marked-outline" size="18" />
          <span class="text-body-2">已选 {{ selected.length }} 条通知</span>
          <v-btn
            :loading="removing"
            color="error"
            prepend-icon="mdi-delete-sweep-outline"
            size="small"
            variant="flat"
            @click="askRemoveSelected"
          >
            批量删除
          </v-btn>
          <v-btn size="small" variant="text" @click="selected = []">清除选择</v-btn>
        </div>

        <p class="notice-scroll-hint admin-panel__summary">左右滑动表格可查看全部列</p>
        <v-data-table-server
          v-model="selected"
          class="admin-data-table notice-table"
          :headers="headers"
          :items="items"
          :items-length="total"
          :items-per-page="pageSize"
          :loading="loading"
          :page="page"
          item-value="id"
          show-select
          @update:options="onOptionsChange"
        >
          <template #loading>
            <SfTableSkeleton :cols="headers.length" :rows="6" />
          </template>
          <template #item.className="{ item }">
            <div class="cell-title cell-nowrap">{{ item.className || '（已删除班级）' }}</div>
          </template>
          <template #item.title="{ item }">
            <div class="cell-title">{{ item.title || '（无标题）' }}</div>
            <div class="cell-sub notice-preview">{{ item.content }}</div>
          </template>
          <template #item.level="{ item }">
            <v-chip :color="item.level === 'urgent' ? 'error' : 'info'" size="small" variant="tonal">
              {{ item.level === 'urgent' ? '紧急' : '普通' }}
            </v-chip>
          </template>
          <template #item.pinned="{ item }">
            <v-chip v-if="item.pinned" color="warning" size="small" variant="tonal">置顶</v-chip>
            <span v-else class="text-medium-emphasis">—</span>
          </template>
          <template #item.popup="{ item }">
            <v-chip v-if="item.popup" color="primary" size="small" variant="tonal">弹窗</v-chip>
            <v-chip v-if="item.fullscreen" class="ml-1" color="deep-purple" size="small" variant="tonal">整屏</v-chip>
            <v-chip v-if="item.speak" class="ml-1" color="teal" size="small" variant="tonal">朗读</v-chip>
            <span v-if="!item.popup && !item.fullscreen && !item.speak" class="text-medium-emphasis">—</span>
          </template>
          <template #item.status="{ item }">
            <v-chip v-if="item.status === 'scheduled'" color="info" size="small" variant="tonal">定时</v-chip>
            <v-chip v-else color="success" size="small" variant="tonal">已发送</v-chip>
          </template>
          <template #item.publishAt="{ item }">{{ item.status === 'scheduled' ? '定时 ' : '' }}{{ formatDate(item.publishAt) }}</template>
          <template #item.expireAt="{ item }">{{ item.expireAt ? formatDate(item.expireAt) : '不过期' }}</template>
          <template #item.replyCount="{ item }">
            <v-btn
              v-if="item.replyCount"
              color="primary"
              density="comfortable"
              prepend-icon="mdi-reply-outline"
              size="small"
              variant="tonal"
              @click="openReplies(item)"
            >
              {{ item.replyCount }}
            </v-btn>
            <span v-else class="text-medium-emphasis">—</span>
          </template>
          <template #item.actions="{ item }">
            <v-btn color="primary" size="small" variant="text" @click="openEdit(item)">编辑</v-btn>
            <v-btn color="error" size="small" variant="text" @click="askRemove(item)">删除</v-btn>
          </template>
          <template #no-data>
            <div class="py-8 text-medium-emphasis">暂无通知</div>
          </template>
        </v-data-table-server>
      </div>

      <!-- 群发 -->
      <div v-show="tab === 'broadcast'">
        <v-alert class="mb-4" density="compact" type="info" variant="tonal">
          同一份通知内容将一次性发布到所选的全部班级。
        </v-alert>
        <v-select
          v-model="broadcast.classIds"
          :items="classOptions"
          chips
          closable-chips
          density="compact"
          item-title="name"
          item-value="id"
          label="选择目标班级（可多选）"
          multiple
          variant="outlined"
        />
        <v-text-field v-model="broadcast.title" class="mt-3" counter maxlength="64" label="标题（可选）" variant="outlined" />
        <v-textarea v-model="broadcast.content" class="mt-3" counter maxlength="2000" label="内容" rows="6" variant="outlined" />
        <div class="form-grid form-grid--broadcast">
          <v-select v-model="broadcast.level" :items="levelOptions" density="compact" hide-details label="级别" variant="outlined" />
          <v-text-field v-model="broadcast.publishAt" density="compact" hide-details label="定时发送（留空立即发送）" type="datetime-local" variant="outlined" />
          <v-text-field v-model="broadcast.expireAt" density="compact" hide-details label="过期日期（可选）" type="date" variant="outlined" />
          <v-switch v-model="broadcast.pinned" color="primary" density="compact" hide-details label="置顶" />
          <v-switch
            :model-value="broadcast.popup"
            color="primary"
            density="compact"
            hide-details
            label="弹窗提醒"
            @update:model-value="setBroadcastPopup"
          />
          <v-switch
            :model-value="broadcast.fullscreen"
            color="deep-purple"
            density="compact"
            hide-details
            label="整屏展示（覆盖整块大屏，与弹窗二选一）"
            @update:model-value="setBroadcastFullscreen"
          />
          <v-switch v-model="broadcast.speak" color="teal" density="compact" hide-details label="朗读（一体机自动播报）" />
          <v-btn
            :loading="broadcasting"
            color="primary"
            prepend-icon="mdi-send"
            variant="flat"
            @click="submitBroadcast"
          >发布到所选班级</v-btn>
        </div>
      </div>

      <!-- 批量 -->
      <div v-show="tab === 'batch'">
        <v-alert class="mb-4" density="compact" type="info" variant="tonal">
          每一行对应一个班级和一条独立通知，可一次提交多条。
        </v-alert>
        <div class="batch-list">
          <v-card v-for="(row, index) in batchRows" :key="index" class="pa-3 mb-3" variant="outlined">
            <div class="d-flex align-center ga-2 mb-2">
              <div class="text-subtitle-2">第 {{ index + 1 }} 条</div>
              <v-spacer />
              <v-btn :aria-label="'移除第 ' + (index + 1) + ' 条通知'" color="error" density="compact" icon="mdi-delete-outline" variant="text" @click="removeBatchRow(index)" />
            </div>
            <div class="form-grid form-grid--batch-top">
              <v-select v-model="row.classId" :items="classOptions" density="compact" hide-details item-title="name" item-value="id" label="班级" variant="outlined" />
              <v-text-field v-model="row.title" counter density="compact" maxlength="64" label="标题（可选）" variant="outlined" />
            </div>
            <v-textarea v-model="row.content" class="mt-2" counter density="compact" maxlength="2000" label="内容" rows="3" variant="outlined" />
            <div class="form-grid form-grid--batch-bottom">
              <v-select v-model="row.level" :items="levelOptions" density="compact" hide-details label="级别" variant="outlined" />
              <v-text-field v-model="row.publishAt" density="compact" hide-details label="定时发送（留空立即发送）" type="datetime-local" variant="outlined" />
              <v-text-field v-model="row.expireAt" density="compact" hide-details label="过期日期（可选）" type="date" variant="outlined" />
              <v-switch v-model="row.pinned" color="primary" density="compact" hide-details label="置顶" />
              <v-switch
                :model-value="row.popup"
                color="primary"
                density="compact"
                hide-details
                label="弹窗提醒"
                @update:model-value="(value) => setRowPopup(row, value)"
              />
              <v-switch
                :model-value="row.fullscreen"
                color="deep-purple"
                density="compact"
                hide-details
                label="整屏展示（与弹窗二选一）"
                @update:model-value="(value) => setRowFullscreen(row, value)"
              />
              <v-switch v-model="row.speak" color="teal" density="compact" hide-details label="朗读（一体机自动播报）" />
            </div>
          </v-card>
        </div>
        <div class="notice-batch-actions">
          <v-btn prepend-icon="mdi-plus" variant="tonal" @click="addBatchRow">添加一条</v-btn>
          <v-btn :loading="batching" color="primary" prepend-icon="mdi-send" variant="flat" @click="submitBatch">批量发送</v-btn>
        </div>
      </div>

      <!-- 全局公告 / 通知（仅超级管理员） -->
      <div v-if="isOwner" v-show="tab === 'global'">
        <v-alert class="mb-4" density="compact" type="info" variant="tonal">
          全局公告会显示在全部或所选范围内的班级大屏顶栏下方、所有卡片和通知的上方，样式为金黄色；一行只显示一条，内容过长时自动滚动。
        </v-alert>

        <v-card class="pa-4 mb-4" variant="outlined">
          <div class="text-subtitle-1 font-weight-bold mb-3">
            {{ globalEditingId ? '编辑全局公告' : '新增全局公告 / 通知' }}
          </div>
          <div class="form-grid form-grid--global-top">
            <v-text-field
              v-model="globalForm.title"
              counter
              density="compact"
              hide-details
              label="标题（可选）"
              maxlength="64"
              variant="outlined"
            />
            <v-select
              v-model="globalForm.type"
              :items="globalTypeOptions"
              density="compact"
              hide-details
              label="类型"
              variant="outlined"
            />
          </div>
          <v-textarea
            v-model="globalForm.content"
            class="mt-3"
            counter
            density="compact"
            hide-details
            label="内容"
            maxlength="2000"
            rows="3"
            variant="outlined"
          />
          <div class="form-grid form-grid--global-time mt-3">
            <v-text-field
              v-model="globalForm.publishAt"
              density="compact"
              hide-details
              label="定时发送（留空立即发送）"
              type="datetime-local"
              variant="outlined"
            />
            <v-text-field
              v-model="globalForm.expireAt"
              density="compact"
              hide-details
              label="过期时间（可选）"
              type="datetime-local"
              variant="outlined"
            />
          </div>
          <div class="form-grid form-grid--global-time mt-3">
            <v-select
              v-model="globalForm.audienceMode"
              :items="globalAudienceModeOptions"
              density="compact"
              hide-details
              label="发送范围"
              variant="outlined"
            />
            <v-select
              v-if="globalForm.audienceMode === 'school'"
              v-model="globalForm.audienceSchools"
              :items="globalSchoolOptions"
              chips
              closable-chips
              density="compact"
              hide-details
              item-title="title"
              item-value="value"
              label="选择学校（可多选）"
              multiple
              variant="outlined"
            />
            <v-select
              v-else-if="globalForm.audienceMode === 'grade'"
              v-model="globalForm.audienceGrades"
              :items="globalGradeOptions"
              chips
              closable-chips
              density="compact"
              hide-details
              item-title="title"
              item-value="value"
              label="选择学校-年级（可多选）"
              multiple
              variant="outlined"
            />
            <v-select
              v-else-if="globalForm.audienceMode === 'class'"
              v-model="globalForm.audienceClassIds"
              :items="globalClassOptions"
              chips
              closable-chips
              density="compact"
              hide-details
              item-title="title"
              item-value="value"
              label="选择班级（可多选）"
              multiple
              variant="outlined"
            />
          </div>
          <div class="d-flex align-center ga-2 mt-3">
            <v-btn
              :loading="globalSaving"
              color="primary"
              prepend-icon="mdi-send"
              variant="flat"
              @click="submitGlobal"
            >
              {{ globalEditingId ? '保存修改' : '发布全局公告' }}
            </v-btn>
            <v-btn v-if="globalEditingId" variant="text" @click="resetGlobalForm">取消编辑</v-btn>
          </div>
        </v-card>

        <div class="d-flex align-center mb-2">
          <div class="text-subtitle-2">已发布 / 定时公告</div>
          <v-spacer />
          <v-btn :loading="globalLoading" prepend-icon="mdi-refresh" size="small" variant="tonal" @click="loadGlobal">
            刷新
          </v-btn>
        </div>
        <div v-if="globalLoading && globalItems.length === 0" class="py-6 text-center text-medium-emphasis">加载中…</div>
        <div v-else-if="globalItems.length === 0" class="py-6 text-center text-medium-emphasis">暂无全局公告</div>
        <v-card v-else v-for="item in globalItems" :key="item.id" class="pa-3 mb-3" variant="outlined">
          <div class="d-flex align-center flex-wrap ga-2 mb-1">
            <v-chip :color="item.type === 'notification' ? 'amber-darken-2' : 'amber'" size="small" variant="tonal">
              {{ item.type === 'notification' ? '通知' : '公告' }}
            </v-chip>
            <v-chip
              :color="item.status === 'active' ? 'success' : item.status === 'scheduled' ? 'info' : 'grey'"
              size="small"
              variant="tonal"
            >
              {{ globalStatusLabel(item.status) }}
            </v-chip>
            <v-chip size="small" variant="outlined">{{ globalAudienceLabel(item.audience) }}</v-chip>
            <strong class="text-subtitle-2">{{ item.title || '（无标题）' }}</strong>
            <v-spacer />
            <v-btn size="small" variant="text" prepend-icon="mdi-pencil-outline" @click="editGlobal(item)">编辑</v-btn>
            <v-btn color="error" size="small" variant="text" prepend-icon="mdi-delete-outline" @click="removeGlobal(item)">删除</v-btn>
          </div>
          <div class="text-body-2 global-content-preview">{{ item.content }}</div>
          <div class="text-caption text-medium-emphasis mt-2">
            发送：{{ formatDate(item.publishAt) }} · 过期：{{ item.expireAt ? formatDate(item.expireAt) : '不过期' }}
          </div>
        </v-card>
      </div>
    </v-card>

    <v-dialog v-model="confirmOpen" max-width="420">
      <v-card>
        <v-card-title>{{ confirmMode === 'batch' ? '批量删除通知' : '删除通知' }}</v-card-title>
        <v-card-text class="text-body-2">
          <template v-if="confirmMode === 'batch'">
            确定删除已选中的 {{ selected.length }} 条通知吗？删除后不可恢复，这些通知会立即从对应班级的大屏上消失。
          </template>
          <template v-else>
            确定删除「{{ confirmTarget?.className || '' }}」班级的通知「{{ confirmTarget?.title || confirmTarget?.content?.slice(0, 12) || '无标题' }}」吗？删除后不可恢复。
          </template>
        </v-card-text>
        <v-card-actions>
          <v-btn variant="text" @click="confirmOpen = false">取消</v-btn>
          <v-spacer />
          <v-btn :loading="removing" color="error" variant="flat" @click="doRemove">确认删除</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="replyOpen" max-width="640" scrollable>
      <v-card v-if="replyNotice" class="rounded-xl">
        <v-card-title class="d-flex align-center pa-4 text-h6">
          <v-icon class="mr-2" color="primary">mdi-reply-outline</v-icon>
          <span class="text-truncate">一体机回复</span>
          <v-spacer />
          <v-btn icon="mdi-close" variant="text" @click="replyOpen = false" />
        </v-card-title>
        <v-divider />
        <v-card-text class="pa-4">
          <div class="text-subtitle-1 font-weight-bold mb-1">{{ replyNotice.title || '（无标题）' }}</div>
          <div class="text-caption text-medium-emphasis mb-3">
            {{ replyNotice.className || '（已删除班级）' }} · 共 {{ replyItems.length }} 条回复
          </div>
          <div v-if="replyLoading" class="py-6 text-center text-medium-emphasis">加载中…</div>
          <div v-else-if="replyItems.length === 0" class="py-6 text-center text-medium-emphasis">暂无回复</div>
          <div v-else class="reply-list">
            <div v-for="reply in replyItems" :key="reply.id" class="reply-item">
              <div class="reply-item__meta">
                <strong>{{ reply.authorName || '匿名' }}</strong>
                <span>{{ reply.deviceName || '未知设备' }}</span>
                <span class="ml-auto">{{ formatDate(reply.createdAt) }}</span>
              </div>
              <div class="reply-item__text">{{ reply.content }}</div>
            </div>
          </div>
        </v-card-text>
      </v-card>
    </v-dialog>

    <v-dialog v-model="editOpen" max-width="640" scrollable>
      <v-card v-if="editTarget" class="rounded-xl">
        <v-card-title class="d-flex align-center pa-4 text-h6">
          <v-icon class="mr-2" color="primary">mdi-pencil-outline</v-icon>
          <span class="text-truncate">修改通知</span>
          <v-spacer />
          <v-btn icon="mdi-close" variant="text" @click="editOpen = false" />
        </v-card-title>
        <v-divider />
        <v-card-text class="pa-4">
          <div class="text-caption text-medium-emphasis mb-3">
            {{ editTarget.className || '（已删除班级）' }} · 修改后对应大屏会立即同步；弹窗/整屏/置顶至少保留一项。
          </div>
          <v-text-field v-model="editForm.title" class="mb-2" counter="64" label="标题（可留空）" maxlength="64" />
          <v-textarea v-model="editForm.content" auto-grow label="内容" maxlength="2000" rows="4" />
          <div class="d-flex flex-wrap align-center ga-4 mt-2">
            <v-select
              v-model="editForm.level"
              :items="levelOptions"
              density="compact"
              hide-details
              label="级别"
              style="max-width: 140px"
            />
            <v-text-field
              v-model="editForm.expireAt"
              clearable
              density="compact"
              hide-details
              label="过期时间（留空不过期）"
              style="max-width: 260px"
              type="datetime-local"
            />
          </div>
          <div class="d-flex flex-wrap align-center ga-4 mt-3">
            <v-switch
              :model-value="editForm.pinned"
              color="warning"
              density="compact"
              hide-details
              label="置顶"
              @update:model-value="(value) => (editForm.pinned = value === true)"
            />
            <v-switch
              :model-value="editForm.popup"
              color="primary"
              density="compact"
              hide-details
              label="弹窗提醒"
              @update:model-value="setEditPopup"
            />
            <v-switch
              :model-value="editForm.fullscreen"
              color="deep-purple"
              density="compact"
              hide-details
              label="整屏展示（与弹窗二选一）"
              @update:model-value="setEditFullscreen"
            />
            <v-switch
              :model-value="editForm.speak"
              color="teal"
              density="compact"
              hide-details
              label="朗读"
              @update:model-value="(value) => (editForm.speak = value === true)"
            />
          </div>
        </v-card-text>
        <v-divider />
        <v-card-actions>
          <v-btn variant="text" @click="editOpen = false">取消</v-btn>
          <v-spacer />
          <v-btn :loading="savingEdit" color="primary" prepend-icon="mdi-content-save" variant="flat" @click="submitEdit">保存修改</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack.show" :color="snack.color" timeout="2600">{{ snack.text }}</v-snackbar>
  </div>
</template>

<script setup lang="ts">
import AdminPageHeader from '@/components/AdminPageHeader.vue'
import { computed, onMounted, reactive, ref } from 'vue'
import { loadAllClasses } from '@/lib/classList'
import { useAuthStore } from '@/stores/auth'
import {
  createGlobalAnnouncement,
  deleteGlobalAnnouncement,
  listGlobalAnnouncements,
  updateGlobalAnnouncement,
  type AdminGlobalAnnouncement,
  type GlobalAnnouncementType,
} from '@/lib/globalAnnouncementsApi'
import type { GlobalAnnouncementAudience } from '@starflame/shared'
import SfTableSkeleton from '@/components/skeleton/SfTableSkeleton.vue'
import {
  deleteAdminNotice,
  deleteAdminNotices,
  getAdminNoticeReplies,
  listAdminNotices,
  broadcastNotice,
  batchSendNotices,
  updateAdminNotice,
  type AdminNotice,
  type AdminNoticeReply,
} from '@/lib/noticesApi'

interface ClassOption {
  id: string
  name: string
  school?: string | null
  grade?: string | null
}

interface BatchRow {
  classId: string
  title: string
  content: string
  level: 'info' | 'urgent'
  pinned: boolean
  popup: boolean
  fullscreen: boolean
  speak: boolean
  publishAt: string
  expireAt: string
}

const levelOptions = [
  { title: '普通', value: 'info' },
  { title: '紧急', value: 'urgent' },
]

const auth = useAuthStore()
const isOwner = computed(() => auth.user?.role === 'owner')

const tab = ref<'list' | 'broadcast' | 'batch' | 'global'>('list')

const globalTypeOptions = [
  { title: '公告', value: 'announcement' },
  { title: '通知', value: 'notification' },
]

const globalAudienceModeOptions = [
  { title: '全部班级', value: 'all' },
  { title: '按学校', value: 'school' },
  { title: '按学校-年级', value: 'grade' },
  { title: '按班级', value: 'class' },
]

function globalGradeKey(school: string, grade: string): string {
  return school + '\u0001' + grade
}

// ---- 全局公告 / 通知（仅超级管理员） ----
const globalItems = ref<AdminGlobalAnnouncement[]>([])
const globalLoading = ref(false)
const globalSaving = ref(false)
const globalEditingId = ref('')
const globalForm = reactive({
  title: '',
  content: '',
  type: 'announcement' as GlobalAnnouncementType,
  publishAt: '',
  expireAt: '',
  audienceMode: 'all' as GlobalAnnouncementAudience['mode'],
  audienceSchools: [] as string[],
  audienceGrades: [] as string[],
  audienceClassIds: [] as string[],
})

function resetGlobalForm(): void {
  globalEditingId.value = ''
  globalForm.title = ''
  globalForm.content = ''
  globalForm.type = 'announcement'
  globalForm.publishAt = ''
  globalForm.expireAt = ''
  globalForm.audienceMode = 'all'
  globalForm.audienceSchools = []
  globalForm.audienceGrades = []
  globalForm.audienceClassIds = []
}

function globalStatusLabel(status: AdminGlobalAnnouncement['status']): string {
  if (status === 'scheduled') return '定时待发送'
  if (status === 'expired') return '已过期'
  return '生效中'
}

async function loadGlobal(): Promise<void> {
  if (!isOwner.value) return
  globalLoading.value = true
  try {
    const response = await listGlobalAnnouncements()
    globalItems.value = response.items
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载全局公告失败', 'error')
  } finally {
    globalLoading.value = false
  }
}

function editGlobal(item: AdminGlobalAnnouncement): void {
  globalEditingId.value = item.id
  globalForm.title = item.title
  globalForm.content = item.content
  globalForm.type = item.type
  globalForm.publishAt = toLocalInput(item.publishAt)
  globalForm.expireAt = item.expireAt ? toLocalInput(item.expireAt) : ''
  const audience = item.audience ?? { mode: 'all' as const }
  globalForm.audienceMode = audience.mode
  globalForm.audienceSchools = audience.mode === 'school' ? [...audience.schools] : []
  globalForm.audienceGrades = audience.mode === 'grade'
    ? audience.grades.map((item) => globalGradeKey(item.school, item.grade))
    : []
  globalForm.audienceClassIds = audience.mode === 'class' ? [...audience.classIds] : []
}

function buildGlobalAudience(): GlobalAnnouncementAudience | null {
  if (globalForm.audienceMode === 'all') return { mode: 'all' }
  if (globalForm.audienceMode === 'school') {
    if (!globalForm.audienceSchools.length) {
      notify('请至少选择一所学校', 'error')
      return null
    }
    return { mode: 'school', schools: [...new Set(globalForm.audienceSchools)] }
  }
  if (globalForm.audienceMode === 'grade') {
    if (!globalForm.audienceGrades.length) {
      notify('请至少选择一个学校-年级', 'error')
      return null
    }
    const grades = globalForm.audienceGrades.map((key) => {
      const [school, grade] = key.split('\u0001')
      return { school, grade }
    })
    return { mode: 'grade', grades }
  }
  if (!globalForm.audienceClassIds.length) {
    notify('请至少选择一个班级', 'error')
    return null
  }
  return { mode: 'class', classIds: [...new Set(globalForm.audienceClassIds)] }
}

async function submitGlobal(): Promise<void> {
  const content = globalForm.content.trim()
  if (!content) {
    notify('请填写公告内容', 'error')
    return
  }
  const publishAt = globalForm.publishAt ? new Date(globalForm.publishAt).toISOString() : null
  const expireAt = globalForm.expireAt ? new Date(globalForm.expireAt).toISOString() : null
  if (publishAt && expireAt && new Date(expireAt).getTime() <= new Date(publishAt).getTime()) {
    notify('过期时间必须晚于发送时间', 'error')
    return
  }
  const audience = buildGlobalAudience()
  if (!audience) return
  globalSaving.value = true
  try {
    const input = {
      title: globalForm.title.trim(),
      content,
      type: globalForm.type,
      publishAt,
      expireAt,
      audience,
    }
    if (globalEditingId.value) {
      await updateGlobalAnnouncement(globalEditingId.value, input)
      notify('全局公告已保存')
    } else {
      await createGlobalAnnouncement(input)
      notify('全局公告已发布')
    }
    resetGlobalForm()
    await loadGlobal()
  } catch (error) {
    notify(error instanceof Error ? error.message : '保存失败', 'error')
  } finally {
    globalSaving.value = false
  }
}

async function removeGlobal(item: AdminGlobalAnnouncement): Promise<void> {
  if (!window.confirm('确定删除这条全局公告吗？删除后所有班级大屏会立即移除。')) return
  try {
    await deleteGlobalAnnouncement(item.id)
    if (globalEditingId.value === item.id) resetGlobalForm()
    notify('已删除全局公告')
    await loadGlobal()
  } catch (error) {
    notify(error instanceof Error ? error.message : '删除失败', 'error')
  }
}

const headers = [
  { title: '班级', key: 'className' },
  { title: '通知', key: 'title' },
  { title: '级别', key: 'level', sortable: false },
  { title: '置顶', key: 'pinned', sortable: false },
  { title: '弹窗提醒', key: 'popup', sortable: false },
  { title: '状态', key: 'status', sortable: false },
  { title: '发送时间', key: 'publishAt' },
  { title: '过期时间', key: 'expireAt' },
  { title: '回复', key: 'replyCount', sortable: false },
  { title: '操作', key: 'actions', sortable: false, align: 'end' as const },
]

// ---- 班级选项 ----
const classes = ref<ClassOption[]>([])
const classOptions = computed(() => classes.value.map((item) => ({ id: item.id, name: item.name })))
const globalSchoolOptions = computed(() =>
  [...new Set(classes.value.map((item) => item.school?.trim()).filter((item): item is string => Boolean(item)))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
    .map((school) => ({ title: school, value: school })),
)
const globalGradeOptions = computed(() => {
  const seen = new Set<string>()
  const options: { title: string; value: string }[] = []
  for (const item of classes.value) {
    const school = item.school?.trim()
    const grade = item.grade?.trim()
    if (!school || !grade) continue
    const value = globalGradeKey(school, grade)
    if (seen.has(value)) continue
    seen.add(value)
    options.push({ title: school + ' · ' + grade, value })
  }
  return options.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
})
const globalClassOptions = computed(() =>
  classes.value.map((item) => ({
    title: [item.school, item.grade, item.name].filter(Boolean).join(' · '),
    value: item.id,
  })),
)

function globalAudienceLabel(audience: GlobalAnnouncementAudience | null | undefined): string {
  if (!audience || audience.mode === 'all') return '全部班级'
  if (audience.mode === 'school') return '学校：' + audience.schools.join('、')
  if (audience.mode === 'grade') {
    return '学校-年级：' + audience.grades.map((item) => item.school + '·' + item.grade).join('、')
  }
  return '班级：' + audience.classIds.length + ' 个'
}

async function loadClasses(): Promise<void> {
  try {
    // 自动翻页取全：班级超过 100 个时，只取第一页会让班级选择器缺项
    const response = await loadAllClasses<ClassOption>()
    classes.value = response.items
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载班级失败', 'error')
  }
}

// ---- 列表 ----
const items = ref<AdminNotice[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const loading = ref(false)
const keyword = ref('')
const filterClassId = ref<string | null>(null)
let searchTimer: number | undefined

async function load(): Promise<void> {
  loading.value = true
  try {
    // 换页 / 换筛选时清空选择：批量删除只针对当前看到的这批通知
    selected.value = []
    const response = await listAdminNotices({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keyword.value.trim() || undefined,
      classId: filterClassId.value || undefined,
    })
    items.value = response.items
    total.value = response.total
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载通知失败', 'error')
  } finally {
    loading.value = false
  }
}

// ---- 回复查看 ----
const replyOpen = ref(false)
const replyLoading = ref(false)
const replyNotice = ref<AdminNotice | null>(null)
const replyItems = ref<AdminNoticeReply[]>([])

async function openReplies(item: AdminNotice): Promise<void> {
  replyNotice.value = item
  replyItems.value = []
  replyOpen.value = true
  replyLoading.value = true
  try {
    const result = await getAdminNoticeReplies(item.id)
    replyItems.value = result.items
  } catch (error) {
    notify(error instanceof Error ? error.message : '加载回复失败', 'error')
  } finally {
    replyLoading.value = false
  }
}

// ---- 编辑已发送/定时通知 ----
const editOpen = ref(false)
const editTarget = ref<AdminNotice | null>(null)
const savingEdit = ref(false)
const editForm = reactive({
  title: '',
  content: '',
  level: 'info' as 'info' | 'urgent',
  pinned: false,
  popup: false,
  fullscreen: false,
  speak: false,
  expireAt: '',
})

/** ISO 时间转 datetime-local 输入值 */
function toLocalInput(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function openEdit(item: AdminNotice): void {
  editTarget.value = item
  editForm.title = item.title
  editForm.content = item.content
  editForm.level = item.level
  editForm.pinned = item.pinned
  editForm.popup = item.popup
  editForm.fullscreen = item.fullscreen
  editForm.speak = item.speak
  editForm.expireAt = toLocalInput(item.expireAt)
  editOpen.value = true
}

/** 弹窗提醒与整屏展示互斥 */
function setEditPopup(value: boolean | null): void {
  editForm.popup = value === true
  if (editForm.popup) editForm.fullscreen = false
}

function setEditFullscreen(value: boolean | null): void {
  editForm.fullscreen = value === true
  if (editForm.fullscreen) editForm.popup = false
}

async function submitEdit(): Promise<void> {
  if (!editTarget.value || savingEdit.value) return
  if (!editForm.title.trim() && !editForm.content.trim()) {
    notify('标题与内容不能同时为空', 'warning')
    return
  }
  if (!editForm.pinned && !editForm.popup && !editForm.fullscreen) {
    notify('置顶、弹窗提醒和整屏展示至少要保留一项', 'warning')
    return
  }
  savingEdit.value = true
  try {
    await updateAdminNotice(editTarget.value.id, {
      title: editForm.title.trim(),
      content: editForm.content.trim(),
      level: editForm.level,
      pinned: editForm.pinned,
      popup: editForm.popup,
      fullscreen: editForm.fullscreen,
      speak: editForm.speak,
      expireAt: editForm.expireAt ? new Date(editForm.expireAt).toISOString() : null,
    })
    editOpen.value = false
    notify('通知已修改，班级大屏会实时同步', 'success')
    await load()
  } catch (error) {
    notify(error instanceof Error ? error.message : '修改通知失败', 'error')
  } finally {
    savingEdit.value = false
  }
}

function onOptionsChange(options: { page: number; itemsPerPage: number }): void {
  page.value = options.page
  pageSize.value = options.itemsPerPage
  void load()
}

function onFilterChange(): void {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    page.value = 1
    void load()
  }, 300)
}

// ---- 群发 ----
const broadcast = reactive({
  classIds: [] as string[],
  title: '',
  content: '',
  level: 'info' as 'info' | 'urgent',
  pinned: false,
  popup: true,
  fullscreen: false,
  speak: false,
  publishAt: '',
  expireAt: '',
})
const broadcasting = ref(false)

/** 弹窗提醒与整屏展示互斥 */
function setBroadcastPopup(value: boolean | null): void {
  broadcast.popup = value === true
  if (broadcast.popup) broadcast.fullscreen = false
}

function setBroadcastFullscreen(value: boolean | null): void {
  broadcast.fullscreen = value === true
  if (broadcast.fullscreen) broadcast.popup = false
}

async function submitBroadcast(): Promise<void> {
  if (broadcasting.value) return
  if (broadcast.classIds.length === 0) {
    notify('请至少选择一个班级', 'warning')
    return
  }
  if (!broadcast.title.trim() && !broadcast.content.trim()) {
    notify('标题与内容不能同时为空', 'warning')
    return
  }
  if (!broadcast.popup && !broadcast.fullscreen && !broadcast.pinned) {
    notify('弹窗提醒、整屏展示和置顶通知至少要开启一项', 'warning')
    return
  }
  broadcasting.value = true
  try {
    const result = await broadcastNotice(broadcast.classIds, {
      title: broadcast.title.trim(),
      content: broadcast.content.trim(),
      level: broadcast.level,
      pinned: broadcast.pinned,
      popup: broadcast.popup,
      fullscreen: broadcast.fullscreen,
      speak: broadcast.speak,
      expireAt: broadcast.expireAt ? new Date(broadcast.expireAt + 'T23:59:59').toISOString() : null,
      publishAt: broadcast.publishAt ? new Date(broadcast.publishAt).toISOString() : null,
    })
    notify('已发布到 ' + result.created + ' 个班级')
    broadcast.classIds = []
    broadcast.title = ''
    broadcast.content = ''
    broadcast.level = 'info'
    broadcast.pinned = false
    broadcast.popup = true
    broadcast.fullscreen = false
    broadcast.speak = false
    broadcast.expireAt = ''
    broadcast.publishAt = ''
    page.value = 1
    await load()
    tab.value = 'list'
  } catch (error) {
    notify(error instanceof Error ? error.message : '发布失败', 'error')
  } finally {
    broadcasting.value = false
  }
}

// ---- 批量 ----
const batchRows = ref<BatchRow[]>([])
const batching = ref(false)

function emptyRow(): BatchRow {
  return { classId: '', title: '', content: '', level: 'info', pinned: false, popup: true, fullscreen: false, speak: false, publishAt: '', expireAt: '' }
}

function addBatchRow(): void {
  batchRows.value.push(emptyRow())
}

/** 批量行内：弹窗提醒与整屏展示互斥 */
function setRowPopup(row: BatchRow, value: boolean | null): void {
  row.popup = value === true
  if (row.popup) row.fullscreen = false
}

function setRowFullscreen(row: BatchRow, value: boolean | null): void {
  row.fullscreen = value === true
  if (row.fullscreen) row.popup = false
}

function removeBatchRow(index: number): void {
  batchRows.value.splice(index, 1)
}

async function submitBatch(): Promise<void> {
  if (batching.value) return
  const filled = batchRows.value.filter((row) => row.title.trim() || row.content.trim())
  if (filled.length === 0) {
    notify('请至少填写一条通知内容', 'warning')
    return
  }
  if (filled.some((row) => !row.classId)) {
    notify('每条通知都需要选择一个班级', 'warning')
    return
  }
  if (filled.some((row) => !row.popup && !row.fullscreen && !row.pinned)) {
    notify('每条通知的弹窗提醒、整屏展示和置顶通知至少要开启一项', 'warning')
    return
  }
  batching.value = true
  try {
    const result = await batchSendNotices(
      filled.map((row) => ({
        classId: row.classId,
        title: row.title.trim(),
        content: row.content.trim(),
        level: row.level,
        pinned: row.pinned,
        popup: row.popup,
        fullscreen: row.fullscreen,
        speak: row.speak,
        expireAt: row.expireAt ? new Date(row.expireAt + 'T23:59:59').toISOString() : null,
        publishAt: row.publishAt ? new Date(row.publishAt).toISOString() : null,
      })),
    )
    notify('已发送 ' + result.created + ' 条通知')
    batchRows.value = [emptyRow()]
    page.value = 1
    await load()
    tab.value = 'list'
  } catch (error) {
    notify(error instanceof Error ? error.message : '发送失败', 'error')
  } finally {
    batching.value = false
  }
}

// ---- 删除 ----
const selected = ref<string[]>([])
const confirmOpen = ref(false)
const confirmMode = ref<'single' | 'batch'>('single')
const confirmTarget = ref<AdminNotice | null>(null)
const removing = ref(false)

function askRemove(item: AdminNotice): void {
  confirmMode.value = 'single'
  confirmTarget.value = item
  confirmOpen.value = true
}

function askRemoveSelected(): void {
  if (selected.value.length === 0) return
  confirmMode.value = 'batch'
  confirmTarget.value = null
  confirmOpen.value = true
}

async function doRemove(): Promise<void> {
  const batch = confirmMode.value === 'batch'
  const ids = batch ? [...selected.value] : confirmTarget.value ? [confirmTarget.value.id] : []
  if (ids.length === 0) return
  removing.value = true
  try {
    if (batch) {
      const result = await deleteAdminNotices(ids)
      notify(result.missing > 0 ? '已删除 ' + result.deleted + ' 条通知（' + result.missing + ' 条已被删除）' : '已删除 ' + result.deleted + ' 条通知')
    } else {
      await deleteAdminNotice(ids[0])
      notify('已删除')
    }
    confirmOpen.value = false
    confirmTarget.value = null
    selected.value = []
    // 删掉当前页最后几条时回退一页，避免停在空白页
    if (items.value.length > 0 && items.value.length <= ids.length && page.value > 1) page.value -= 1
    await load()
  } catch (error) {
    notify(error instanceof Error ? error.message : '删除失败', 'error')
  } finally {
    removing.value = false
  }
}

// ---- 通用 ----
const snack = reactive({ show: false, text: '', color: 'success' })

function notify(text: string, color = 'success'): void {
  snack.text = text
  snack.color = color
  snack.show = true
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + '/' + pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}

onMounted(async () => {
  await loadClasses()
  batchRows.value = [emptyRow()]
  await load()
  if (isOwner.value) await loadGlobal()
})
</script>

<style scoped>
.notice-tabs {
  border-bottom: 1px solid var(--border);
}

.notice-scroll-hint {
  display: none;
  margin-bottom: 8px;
}

.notice-table .cell-title {
  min-width: 8em;
}

.notice-batch-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
}

.notice-filters {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  margin-bottom: 16px;
}

.bulk-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  padding: 6px 10px;
  border: 1px solid rgba(var(--v-theme-error), 0.28);
  border-radius: 10px;
  background: rgba(var(--v-theme-error), 0.06);
  color: rgb(var(--v-theme-error));
}

.cell-nowrap {
  white-space: nowrap;
}

.notice-preview {
  max-width: 520px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.batch-list {
  max-height: 60vh;
  overflow-y: auto;
  padding-right: 4px;
}

.form-grid {
  display: grid;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}

.form-grid--broadcast {
  grid-template-columns: 150px 200px 110px 130px minmax(0, 1fr);
  justify-items: start;
}

.form-grid--batch-top {
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
}

.form-grid--batch-bottom {
  grid-template-columns: 150px 200px 110px 130px;
  justify-items: start;
}

.form-grid--global-top {
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
}

.form-grid--global-time {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}

.global-content-preview {
  white-space: pre-wrap;
  word-break: break-word;
}

.form-grid > .v-input {
  width: 100%;
  min-width: 0;
}

.form-grid > .v-btn {
  justify-self: end;
}

.reply-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.reply-item {
  padding: 10px 14px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 12px;
  background: rgba(var(--v-theme-surface-variant), 0.35);
}

.reply-item__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 4px;
  font-size: 12px;
  color: rgba(var(--v-theme-on-surface), 0.62);
}

.reply-item__meta strong {
  font-size: 13px;
  color: rgba(var(--v-theme-on-surface), 0.92);
}

.reply-item__text {
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.6;
}

@media (max-width: 900px) {
  .form-grid--broadcast,
  .form-grid--batch-top,
  .form-grid--batch-bottom,
  .form-grid--global-top,
  .form-grid--global-time {
    grid-template-columns: minmax(0, 1fr);
  }

  .form-grid > .v-btn {
    justify-self: stretch;
  }
}

@media (max-width: 720px) {
  .notice-filters {
    grid-template-columns: minmax(0, 1fr);
  }

  .notice-scroll-hint {
    display: block;
  }

  .notice-batch-actions > .v-btn {
    flex: 1 1 auto;
  }
}
</style>
