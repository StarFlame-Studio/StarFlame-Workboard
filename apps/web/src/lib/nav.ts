// 多页面导航：每个页面是独立入口，使用无 .html 后缀的地址（由 Nginx 重写）
export const ROUTES = {
  board: '/',
  home: '/home',
  welcome: '/welcome',
  bind: '/bind',
  settings: '/settings',
  list: '/list',
  exams: '/exams',
  templates: '/templates',
} as const

export type PageName = keyof typeof ROUTES

/**
 * 教师端首页的「本次会话已逛过首页」标记。
 *
 * 教师码登录的设备打开站点根地址时先落到 /home；
 * 从首页点进看板或其它页面后，本标签页内再回到看板就不再弹回首页，避免来回跳。
 * 标记存在 sessionStorage：新开标签页 / 重新打开站点时，教师仍然先看到首页。
 */
const TEACHER_HOME_VISITED_KEY = 'sf.teacherHome.visited'

export function markTeacherHomeVisited(): void {
  try {
    sessionStorage.setItem(TEACHER_HOME_VISITED_KEY, '1')
  } catch {
    // 隐私模式下拿不到 sessionStorage：退化为每次都回首页，不影响使用
  }
}

export function teacherHomeVisited(): boolean {
  try {
    return sessionStorage.getItem(TEACHER_HOME_VISITED_KEY) === '1'
  } catch {
    return false
  }
}

export function navigate(page: PageName): void {
  window.location.href = ROUTES[page]
}

export function navigateWithQuery(page: PageName, query: Record<string, string>): void {
  const params = new URLSearchParams(query)
  const base = ROUTES[page]
  window.location.href = base + (base.includes('?') ? '&' : '?') + params.toString()
}

export function back(): void {
  if (window.history.length > 1) window.history.back()
  else window.location.href = ROUTES.board
}
