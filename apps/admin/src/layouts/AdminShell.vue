<template>
  <v-app class="admin-shell">
    <v-navigation-drawer
      id="admin-navigation"
      v-model="drawer"
      aria-label="管理后台导航"
      class="shell-drawer"
      :permanent="!mobile"
      :retain-focus="mobile"
      :temporary="mobile"
      width="232"
      @keydown.esc.stop.prevent="closeDrawer"
    >
      <div class="shell-brand-row">
        <a class="shell-brand" href="/">
          <span class="shell-brand__logo"><img alt="" :src="logoUrl" /></span>
          <span class="shell-brand__text">
            <strong>星焰作业板</strong>
            <small>管理后台</small>
          </span>
        </a>
        <v-btn
          v-if="mobile"
          id="admin-nav-close"
          aria-label="关闭导航菜单"
          icon="mdi-close"
          title="关闭导航菜单"
          variant="text"
          @click="closeDrawer"
        />
      </div>
      <div class="shell-drawer__label">工作台</div>
      <v-list density="comfortable" nav>
        <v-list-item
          v-for="item in navItems"
          :key="item.key"
          class="shell-nav-item"
          :active="item.key === active"
          :aria-current="item.key === active ? (title === item.title ? 'page' : 'location') : undefined"
          :href="item.href"
          :prepend-icon="item.icon"
          :title="item.title"
          @click="mobile && closeDrawer()"
        />
      </v-list>
      <template #append>
        <div class="shell-account">
          <div class="shell-user">
            <div class="shell-user__avatar" aria-hidden="true">{{ avatarText }}</div>
            <div class="shell-user__text">
              <strong :title="displayName">{{ displayName }}</strong>
              <small>{{ roleLabel }}</small>
            </div>
          </div>
          <v-btn block prepend-icon="mdi-logout" variant="text" @click="logout">退出登录</v-btn>
        </div>
      </template>
    </v-navigation-drawer>

    <v-app-bar class="shell-bar" color="transparent" elevation="0" :height="mobile ? 58 : 64">
      <v-btn
        v-if="mobile"
        id="admin-nav-toggle"
        aria-controls="admin-navigation"
        :aria-expanded="drawer"
        aria-label="打开导航菜单"
        icon="mdi-menu"
        title="导航菜单"
        variant="text"
        @click="drawer = !drawer"
      />
      <v-app-bar-title class="shell-bar-title">
        <span v-if="!mobile" class="shell-bar__root">管理后台 <v-icon icon="mdi-chevron-right" size="16" /></span>
        <span>{{ title }}</span>
      </v-app-bar-title>
      <div v-if="auth.user && !mobile" class="shell-identity">
        <span v-if="displayName !== roleLabel" class="shell-identity__name" :title="displayName">{{ displayName }}</span>
        <span class="shell-identity__pill">{{ roleLabel }}</span>
      </div>
      <v-btn aria-label="刷新页面" icon="mdi-refresh" title="刷新页面" variant="text" @click="reload" />
    </v-app-bar>

    <v-main>
      <v-container class="shell-content" fluid>
        <slot />
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useDisplay } from 'vuetify'
import logoUrl from '@/assets/logo.svg'
import { useAuthStore } from '@/stores/auth'

const props = defineProps<{ active: string; title: string }>()

const auth = useAuthStore()

/** 移动端：侧栏改为抽屉，默认收起，由顶栏汉堡按钮唤出 */
const { mobile } = useDisplay()
const drawer = ref(!mobile.value)

watch(mobile, (isMobile) => {
  drawer.value = !isMobile
})

watch(drawer, (open) => {
  if (!mobile.value) return
  document.getElementById(open ? 'admin-nav-close' : 'admin-nav-toggle')?.focus()
}, { flush: 'post' })

function closeDrawer(): void {
  if (mobile.value) drawer.value = false
}

/** 多页面站点的导航表：href 为静态页面地址，点击即整页跳转 */
const NAV = [
  { key: 'overview', title: '概览', icon: 'mdi-view-dashboard-outline', href: '/' },
  { key: 'classes', title: '班级', icon: 'mdi-google-classroom', href: '/classes' },
  { key: 'notices', title: '通知', icon: 'mdi-bullhorn-outline', href: '/notices' },
  { key: 'users', title: '用户', icon: 'mdi-account-multiple-outline', href: '/users' },
  { key: 'devices', title: '设备', icon: 'mdi-monitor-dashboard', href: '/devices' },
  { key: 'schedule', title: '作息安排', icon: 'mdi-calendar-clock', href: '/schedule' },
  { key: 'wallpapersources', title: '壁纸图源', icon: 'mdi-image-outline', href: '/wallpaper-sources' },
  { key: 'feedback', title: '帮助与反馈', icon: 'mdi-lifebuoy', href: '/feedback' },
  { key: 'votes', title: '功能投票', icon: 'mdi-vote', href: '/votes' },
  { key: 'releasenotes', title: '更新日志', icon: 'mdi-history', href: '/releasenotes' },
  { key: 'audit', title: '审计日志', icon: 'mdi-clipboard-list-outline', href: '/audit' },
]

/** 菜单按角色收敛：超级管理员看全部；管理员看概览/班级/通知/设备/作息；教师只保留班级 */
const ADMIN_NAV_KEYS = ['overview', 'classes', 'notices', 'devices', 'schedule']
const isOwner = computed(() => auth.user?.role === 'owner')
const isAdmin = computed(() => auth.user?.role === 'owner' || auth.user?.role === 'admin')
const navItems = computed(() => {
  if (isOwner.value) return NAV
  if (isAdmin.value) return NAV.filter((item) => ADMIN_NAV_KEYS.includes(item.key))
  return NAV.filter((item) => item.key === 'classes')
})

const displayName = computed(() => auth.user?.name ?? auth.user?.username ?? '未登录')
const avatarText = computed(() => (auth.user?.name ?? auth.user?.username ?? '星').slice(0, 1))
const roleLabel = computed(() => {
  const role = auth.user?.role
  if (role === 'owner') return '超级管理员'
  if (role === 'admin') return '管理员'
  return '教师'
})

function reload(): void {
  window.location.reload()
}

async function logout(): Promise<void> {
  await auth.logout()
  window.location.replace('/login')
}

onMounted(async () => {
  if (!auth.user) await auth.loadMe()
  // 兜底：会话中途被解绑（或换设备才登录的老账号），任何时候都以服务端为准
  if (auth.user && auth.user.passportBound === false) {
    window.location.replace('/bind')
    return
  }
  // 没有当前页面权限的账号落到自己有权限的第一个页面，避免打开后被接口 403
  const allowed = navItems.value.some((item) => item.key === props.active)
  if (!allowed) window.location.replace(navItems.value[0]?.href ?? '/classes')
})
</script>

<style scoped>
.shell-brand-row {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 14px 8px 14px 12px;
  border-bottom: 1px solid var(--border);
}

.shell-brand {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 6px;
  border-radius: var(--r-sm);
  color: var(--text-1);
  text-decoration: none;
}

.shell-brand:hover {
  background: var(--bg-hover);
}

.shell-brand__logo {
  display: grid;
  flex: 0 0 42px;
  place-items: center;
  height: 42px;
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--brand-soft);
}

.shell-brand__logo img {
  width: 34px;
  height: 34px;
  object-fit: contain;
}

.shell-brand__text,
.shell-user__text {
  display: grid;
  gap: 2px;
  min-width: 0;
  line-height: 1.4;
}

.shell-brand__text strong,
.shell-user__text strong {
  overflow: hidden;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shell-brand__text small,
.shell-user__text small {
  color: var(--text-2);
  font-size: 12px;
}

.shell-drawer__label {
  margin: 20px 18px 0;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
}

.shell-drawer :deep(.v-list) {
  padding-inline: 12px !important;
}

.shell-nav-item {
  position: relative;
  min-height: 44px;
}

.shell-nav-item :deep(.v-list-item__prepend > .v-icon) {
  margin-inline-end: 12px;
}

.shell-nav-item.v-list-item--active {
  background: var(--brand-soft);
  color: var(--admin-accent-text);
}

.shell-nav-item.v-list-item--active :deep(.v-list-item-title) {
  font-weight: 700;
}

.shell-nav-item.v-list-item--active::before {
  position: absolute;
  inset-block: 12px;
  inset-inline-start: 0;
  width: 3px;
  border-radius: var(--r-pill);
  background: currentColor;
  content: '';
}

.shell-account {
  margin: 10px 12px 14px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--bg-card-sub);
}

.shell-user {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 2px 6px;
}

.shell-user__avatar {
  display: grid;
  flex: 0 0 36px;
  place-items: center;
  height: 36px;
  border-radius: var(--r-xs);
  background: var(--brand-soft);
  color: var(--admin-accent-text);
  font-weight: 700;
}

.admin-shell .shell-bar.v-toolbar {
  border-bottom: 1px solid var(--border);
  background: var(--bg-card) !important;
  backdrop-filter: none;
}

.shell-bar :deep(.v-toolbar__content) {
  gap: 8px;
  padding-inline: var(--admin-gutter);
}

.shell-bar-title {
  min-width: 0;
  margin-inline-start: 0 !important;
  color: var(--text-1);
  font-size: 15px !important;
  font-weight: 700 !important;
}

.shell-bar__root {
  color: var(--text-2);
  font-weight: 500;
}

.shell-bar .v-btn {
  flex-shrink: 0;
}

.shell-identity {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
}

.shell-identity__name {
  max-width: 160px;
  overflow: hidden;
  color: var(--text-2);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shell-identity__pill {
  padding: 3px 10px;
  border-radius: var(--r-pill);
  background: var(--brand-soft);
  color: var(--admin-accent-text);
  font-size: 12px;
  font-weight: 600;
}

.shell-content {
  width: 100%;
  max-width: var(--data-max);
  min-width: 0;
  padding: clamp(20px, 3vw, 36px) var(--admin-gutter);
}

@media (max-width: 600px) {
  .shell-bar :deep(.v-toolbar__content) {
    padding-inline: 6px;
  }
}
</style>
