import { createApp, h, type Component } from 'vue'
import { createPinia } from 'pinia'
import { ACCESS_TOKEN_STORAGE_KEY } from '@starflame/shared'
import vuetify from '@/plugins/vuetify'
import { setLogoutHandler, startApiBaseWatchdog } from '@/lib/api'
import { invalidateProbe, probeSession } from '@/lib/sessionProbe'
import AdminShell from '@/layouts/AdminShell.vue'
import '@/styles/mdi-subset.css'
import '@/style.css'

const LOGIN_PAGE = '/login'
const BIND_PAGE = '/bind'

function clearTokens(): void {
  localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY)
  localStorage.removeItem('sf.refreshToken')
  localStorage.removeItem('sf.passportBound')
  localStorage.removeItem('sf.userRole')
  invalidateProbe()
}

function hasToken(): boolean {
  return Boolean(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY))
}

/** 主接口域名连不上时自动降级到备用域名，恢复后自动切回（见 lib/api.ts） */
function installApiWatchdog(): void {
  try {
    startApiBaseWatchdog()
  } catch {
    // 探测失败不能影响页面启动
  }
}

function installLogoutHandler(): void {
  setLogoutHandler(() => {
    clearTokens()
    if (!window.location.pathname.startsWith(LOGIN_PAGE)) {
      window.location.replace(LOGIN_PAGE)
    }
  })
}

/**
 * 挂载一个后台页面（多页面站点：每个 HTML 对应一次独立启动）
 * 未登录直接跳登录页，不做前端路由拦截。
 */
const ADMIN_ONLY_ROLES = ['owner', 'admin']
const OWNER_ONLY_PAGES = ['users', 'audit', 'votes', 'feedback', 'wallpapersources']
const TEACHER_PAGES = ['classes']

export async function mountAdminPage(page: Component, active: string, title: string): Promise<void> {
  if (!hasToken()) {
    window.location.replace(LOGIN_PAGE)
    return
  }
  // 以服务端为准：旧会话（部署前就登录过、本地没有标记）也必须先绑定通行证
  const user = await probeSession(true)
  if (!user) {
    // 接口异常/断网时不能退回本地缓存角色并默认放行
    clearTokens()
    window.location.replace(LOGIN_PAGE)
    return
  }
  if (user.passportBound === false) {
    localStorage.setItem('sf.passportBound', '0')
    window.location.replace(BIND_PAGE)
    return
  }
  localStorage.setItem('sf.passportBound', '1')
  // 页面级准入：教师只能进班级页；用户与审计只有超级管理员能进；其余管理页 owner/admin 可用
  const role = user.role
  if (role === 'teacher' && !TEACHER_PAGES.includes(active)) {
    window.location.replace('/classes')
    return
  }
  if (OWNER_ONLY_PAGES.includes(active) && role !== 'owner') {
    window.location.replace(ADMIN_ONLY_ROLES.includes(role) ? '/' : '/classes')
    return
  }
  document.title = '星焰作业板 · ' + title + ' · 管理后台'
  installLogoutHandler()
  const app = createApp({
    name: 'AdminPageRoot',
    render: () => h(AdminShell, { active, title }, { default: () => h(page) }),
  })
  app.use(createPinia())
  app.use(vuetify)
  app.mount('#app')
}

/** 挂载登录页：已登录则直接回概览 */
export async function mountLoginPage(page: Component): Promise<void> {
  if (hasToken()) {
    const user = await probeSession(true)
    window.location.replace(user && user.passportBound === false ? BIND_PAGE : '/')
    return
  }
  document.title = '登录 · 星焰作业板管理后台'
  installLogoutHandler()
  const app = createApp(page)
  app.use(createPinia())
  app.use(vuetify)
  app.mount('#app')
}

/** 挂载绑定页：必须已登录且未绑定通行证 */
export async function mountBindPage(page: Component): Promise<void> {
  if (!hasToken()) {
    window.location.replace(LOGIN_PAGE)
    return
  }
  const user = await probeSession(true)
  // 已经绑过（或换了设备还在旧会话）就不用再绑
  if (!user || user.passportBound !== false) {
    window.location.replace('/')
    return
  }
  localStorage.setItem('sf.passportBound', '0')
  document.title = '绑定星焰通行证 · 星焰作业板管理后台'
  installLogoutHandler()
  const app = createApp(page)
  app.use(createPinia())
  app.use(vuetify)
  app.mount('#app')
}

// 所有后台页面共用：启动时探测主接口域名，不可用则自动降级到备用域名
installApiWatchdog()
