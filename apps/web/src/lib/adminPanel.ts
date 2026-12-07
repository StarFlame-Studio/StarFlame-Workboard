/**
 * 后台管理面板地址。
 *
 * 与 API 同族域名（zyapi.* → zyadmin.*）；部署到别的域名时用 VITE_ADMIN_URL 覆盖。
 * 欢迎页与教师端首页共用这一份，避免两处各写一遍推导规则。
 */
import { apiBase } from './api'

export const ADMIN_PANEL_URL = (() => {
  const override = import.meta.env.VITE_ADMIN_URL as string | undefined
  if (override) return override
  try {
    const url = new URL(apiBase)
    if (url.hostname.startsWith('zyapi.')) {
      url.hostname = `zyadmin.${url.hostname.slice('zyapi.'.length)}`
      url.pathname = '/'
      return url.origin
    }
  } catch {
    /* 开发环境 apiBase 是相对路径，退到生产域名 */
  }
  return 'https://zyadmin.starflameleap.com'
})()
