import type { UserInfo } from '@starflame/shared'
import { getData } from '@/lib/api'

/**
 * 会话探测：进后台前先问一次服务端「我是谁、绑没绑通行证」。
 *
 * 之前只靠 localStorage 的 sf.passportBound 标记判断，部署前就已登录的旧会话、
 * 或者在别的设备上登录的老账号，本地没有这个键，于是直接放进了后台。
 * 改成以服务端为准后，绑定状态和角色都在每次进页面时刷新。
 */
const TTL = 15000

let cached: { user: UserInfo; at: number } | null = null

export async function probeSession(force = false): Promise<UserInfo | null> {
  if (!force && cached && Date.now() - cached.at < TTL) return cached.user
  try {
    const user = await getData<UserInfo>('/auth/me')
    cached = { user, at: Date.now() }
    return user
  } catch {
    cached = null
    return null
  }
}

/** 登录、绑定、退出后让缓存失效，避免把旧身份带进下一次判定 */
export function invalidateProbe(): void {
  cached = null
}
