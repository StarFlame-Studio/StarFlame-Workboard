import { defineStore } from 'pinia'
import { DEVICE_TOKEN_STORAGE_KEY, type AccessPermission, type DeviceRole } from '@starflame/shared'
import { getData, postCloudLogin, postData } from '@/lib/api'
import { startPresence, stopPresence } from '@/lib/presence'
import { connectRealtime, disconnectRealtime } from '@/lib/realtime'

export type AccessRole = DeviceRole

/**
 * 角色缓存键。只用于界面路由（教师设备进首页），不参与任何权限判断——
 * 权限一律以服务端返回的 permission / isReadOnly 为准。
 */
const ROLE_STORAGE_KEY = 'sf.deviceRole'

function cacheRole(role: AccessRole): void {
  try {
    localStorage.setItem(ROLE_STORAGE_KEY, role)
  } catch {
    // 隐私模式下忽略：退化为每次都请求 /device/me 才知道角色
  }
}

export type { AccessPermission }

export interface LoginResult {
  deviceToken: string
  expiresAt: string | null
  role: AccessRole
  roleLabel?: string
  permission: AccessPermission
  device: { id: string; name: string; uuid: string | null; isReadOnly: boolean }
  class: {
    id: string
    name: string
    grade: string | null
    school: string | null
    ownerBound?: boolean
    claimCode?: string | null
    ownerName?: string | null
  }
}

export interface DeviceMe {
  device: {
    id: string
    name: string
    isReadOnly: boolean
    role: AccessRole
    roleLabel?: string
    isGuest?: boolean
    permission: AccessPermission
    lastSeenAt: string | null
  }
  class: {
    id: string
    name: string
    grade: string | null
    school: string | null
    ownerBound?: boolean
    claimCode?: string | null
    ownerName?: string | null
  }
  settings: Record<string, unknown>
}

export const useSessionStore = defineStore('session', {
  state: () => ({
    token: localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY) ?? '',
    device: null as DeviceMe['device'] | null,
    classInfo: null as DeviceMe['class'] | null,
    settings: {} as Record<string, unknown>,
    // 角色缓存在本机：整页跳转（多入口）时不必先请求 /device/me 才知道自己是不是教师，
    // 看板页据此在首屏就决定要不要把教师设备送到 /home。登录 / loadMe / 退出时同步更新。
    role: (localStorage.getItem(ROLE_STORAGE_KEY) as AccessRole | null) ?? 'terminal',
    roleLabel: '' as string,
    permission: 'write' as AccessPermission,
    ready: false,
  }),
  getters: {
    bound: (state) => Boolean(state.token),
    classId: (state) => state.classInfo?.id ?? '',
    /** 只读授权：界面隐藏/禁用一切写操作 */
    readOnly: (state) => state.permission === 'read' || Boolean(state.device?.isReadOnly),
    /** 游客登录（只输班级码，恒定只读） */
    isGuest: (state) => state.role === 'guest',
    /** 身份中文名：服务端返回什么用什么，否则本地兜底 */
    roleText: (state) => state.roleLabel || state.device?.roleLabel || (state.role === 'guest' ? '游客' : ''),
  },
  actions: {
    /**
     * 授权码留空 = 游客只读登录（是否允许由班级设置决定）。
     * 设备名称可选：留空时服务端按授权码身份（一体机 / 老师 / 学生 / 家长 / 游客）自动命名。
     */
    async login(classCode: string, accessCode: string, uuid: string, deviceName?: string) {
      // 登录是「从本地模式切回在线」的唯一入口：本地模式下 http 已被门禁封锁，
      // 必须走不受门禁限制的 loginHttp，否则本地→在线永远卡在 ManualLocalApiError。
      const result = await postCloudLogin<LoginResult>({
        classCode,
        accessCode: accessCode || undefined,
        deviceName: deviceName?.trim() || undefined,
        uuid,
      })
      localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, result.deviceToken)
      this.token = result.deviceToken
      this.device = { ...result.device, role: result.role, permission: result.permission, lastSeenAt: null }
      this.classInfo = result.class
      this.role = result.role
      cacheRole(result.role)
      this.roleLabel = result.roleLabel ?? ''
      this.permission = result.permission
      this.ready = true
      // 登录完成后立即接管心跳：后台的在线状态依赖 last_seen_at 持续刷新
      startPresence()
      // 令牌换了，实时连接也要用新令牌重建，否则后台指令与看板同步都收不到
      disconnectRealtime()
      connectRealtime()
      return result
    },
    async loadMe() {
      const token = this.token
      if (!token) return null
      const result = await getData<DeviceMe>('/device/me')
      // 请求期间可能已退出/重新绑定：旧令牌的响应不能覆盖新会话状态
      if (this.token !== token) return null
      this.device = result.device
      this.classInfo = result.class
      this.settings = result.settings ?? {}
      this.role = result.device.role
      cacheRole(result.device.role)
      this.roleLabel = result.device.roleLabel ?? ''
      this.permission = result.device.permission
      this.ready = true
      return result
    },
    async heartbeat() {
      if (!this.token) return
      try {
        await postData('/device/heartbeat')
      } catch {
        // 心跳失败不阻塞界面
      }
    },
    async logout() {
      try {
        await postData('/device/logout')
      } catch {
        // 忽略
      }
      this.clear()
    },
    clear() {
      stopPresence()
      disconnectRealtime()
      localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY)
      this.token = ''
      this.device = null
      this.classInfo = null
      this.settings = {}
      this.role = 'terminal'
      cacheRole('terminal')
      this.roleLabel = ''
      this.permission = 'write'
      this.ready = false
    },
  },
})
