<template>
  <div>
    <AdminPageHeader title="工作台概览" description="在这里查看班级、设备与今日作业的运行情况。">
      <template v-if="overview.date" #meta>
        <span class="overview-date">统计日期 <time :datetime="overview.date">{{ overview.date }}</time></span>
      </template>
    </AdminPageHeader>

    <v-alert v-if="error" class="mb-4" type="error" variant="tonal">{{ error }}</v-alert>

    <section class="overview-section" aria-labelledby="overview-metrics" :aria-busy="loading">
      <h2 id="overview-metrics" class="overview-section__title">运营概况</h2>
      <div v-if="loading" class="overview-grid" aria-hidden="true">
        <div v-for="card in cards" :key="card.key" class="overview-stat sf-skel-surface">
          <div class="sf-skel-stack" style="flex: 1; min-width: 0">
            <SfSkeleton w="60%" h="12px" />
            <SfSkeleton w="44%" h="28px" />
          </div>
          <SfSkeleton :w="40" h="40px" radius="10px" />
        </div>
      </div>
      <div v-else class="overview-grid">
        <v-card v-for="card in cards" :key="card.key" class="admin-panel overview-stat" variant="flat">
          <dl>
            <dt>{{ card.label }}</dt>
            <dd>{{ error ? '—' : card.value }}</dd>
          </dl>
          <v-avatar :color="card.color" size="40" variant="tonal" aria-hidden="true">
            <v-icon :icon="card.icon" size="20" />
          </v-avatar>
        </v-card>
      </div>
    </section>

    <section class="overview-section" aria-labelledby="overview-actions" :aria-busy="loading">
      <h2 id="overview-actions" class="overview-section__title">快捷操作</h2>
      <div v-if="loading" class="overview-shortcuts overview-shortcuts--loading sf-skel-surface" aria-hidden="true">
        <SfSkeleton v-for="n in (isOwner ? 3 : 2)" :key="n" :w="114" h="36px" radius="12px" />
      </div>
      <v-card v-else class="admin-panel overview-shortcuts" variant="flat">
        <v-btn prepend-icon="mdi-plus" color="primary" variant="flat" @click="go('/classes')">新建班级</v-btn>
        <v-btn v-if="isOwner" prepend-icon="mdi-account-plus" variant="tonal" @click="go('/users')">新建用户</v-btn>
        <v-btn prepend-icon="mdi-monitor-dashboard" variant="text" @click="go('/devices')">查看设备</v-btn>
      </v-card>
    </section>
  </div>
</template>

<script setup lang="ts">
import AdminPageHeader from '@/components/AdminPageHeader.vue'
import { computed, onMounted, reactive, ref } from 'vue'
import { getData } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import SfSkeleton from '@/components/skeleton/SfSkeleton.vue'

interface Overview {
  classCount: number
  userCount: number
  deviceCount: number
  homeworkToday: number
  studentCount: number
  date: string
}

const overview = reactive<Overview>({
  classCount: 0,
  userCount: 0,
  deviceCount: 0,
  homeworkToday: 0,
  studentCount: 0,
  date: '',
})
const loading = ref(true)
const error = ref('')

function go(path: string): void {
  window.location.href = path
}

const auth = useAuthStore()
/** 概览只统计自己创建/加入的班级；用户数属于全站数据，仅超级管理员可见 */
const isOwner = computed(() => auth.user?.role === 'owner')
const cards = computed(() => {
  const all = [
    { key: 'class', label: '班级数', value: overview.classCount, icon: 'mdi-google-classroom', color: 'primary' },
    { key: 'user', label: '用户数', value: overview.userCount, icon: 'mdi-account-multiple-outline', color: 'info' },
    { key: 'device', label: '在线设备', value: overview.deviceCount, icon: 'mdi-monitor-dashboard', color: 'success' },
    { key: 'homework', label: '今日作业', value: overview.homeworkToday, icon: 'mdi-book-open-page-variant', color: 'warning' },
  ]
  return isOwner.value ? all : all.filter((card) => card.key !== 'user')
})

onMounted(async () => {
  try {
    const result = await getData<Overview>('/admin/overview')
    Object.assign(overview, result)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
})
</script>
