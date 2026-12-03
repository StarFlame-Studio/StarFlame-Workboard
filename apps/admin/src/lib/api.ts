import axios from 'axios'
import { ACCESS_TOKEN_STORAGE_KEY, REFRESH_TOKEN_STORAGE_KEY } from '@starflame/shared'

export interface ApiEnvelope<T> {
  code: number
  message: string
  data: T
}

const PROD_API_BASE = 'https://zyapi.starflameleap.com/api'
/** 主域名连不上时的备用接口域名（旧域名继续保留服务） */
const PROD_API_FALLBACK = 'https://zyapi.yanhuoyiyou.cn/api'

const configuredBase =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  (import.meta.env.PROD ? PROD_API_BASE : '/api')

/** 当前生效的接口地址；主域名不可用时会切换到备用域名 */
export let apiBase = configuredBase
let usingFallback = false

export const http = axios.create({ baseURL: apiBase, timeout: 15000 })

/** 只有「主域名配置 + 尚未切到备用」时才允许降级 */
function canUseFallback(): boolean {
  return configuredBase === PROD_API_BASE && !usingFallback
}

/** 网络层连不上（没拿到任何响应）才算，服务端 5xx 不切换 */
function isTransportFailure(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  // 拿到响应说明域名是通的（哪怕 4xx/5xx），换个域名也没用
  return !error.response
}

function switchToFallback(): boolean {
  if (!canUseFallback()) return false
  usingFallback = true
  apiBase = PROD_API_FALLBACK
  console.warn('[api] 主接口域名不可用，已切换到备用域名')
  return true
}

let healthTimer: number | undefined

async function probePrimaryHealth(timeout = 4000): Promise<boolean> {
  if (configuredBase !== PROD_API_BASE) return false
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(PROD_API_BASE + '/health', { cache: 'no-store', signal: controller.signal })
    return res.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * 启动时探测主域名；用备用域名期间每 60 秒回探，恢复后自动切回。
 * 探测失败不影响主流程——真正的请求失败时也会各自触发切换。
 */
export function startApiBaseWatchdog(): void {
  if (configuredBase !== PROD_API_BASE) return
  void (async () => {
    if (await probePrimaryHealth()) return
    switchToFallback()
  })()
  if (healthTimer !== undefined) return
  healthTimer = window.setInterval(() => {
    if (!usingFallback) return
    void (async () => {
      if (!(await probePrimaryHealth())) return
      usingFallback = false
      apiBase = PROD_API_BASE
      console.info('[api] 主接口域名已恢复，切回主域名')
    })()
  }, 60000)
}

http.interceptors.request.use((config) => {
  // apiBase 可能已切换到备用域名，每次请求都取当前值
  config.baseURL = apiBase
  const token = localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)
  if (token) config.headers.Authorization = 'Bearer ' + token
  return config
})

export class ApiError extends Error {
  readonly code: number
  readonly status: number
  constructor(message: string, code: number, status: number) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

let refreshing: Promise<string | null> | null = null
let onLogout: (() => void) | null = null

export function setLogoutHandler(handler: () => void): void {
  onLogout = handler
}

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY)
  if (!refreshToken) return null
  try {
    const response = await axios.post<ApiEnvelope<{ accessToken: string; refreshToken: string }>>(
      apiBase + '/auth/refresh',
      { refreshToken },
      { timeout: 12000 },
    )
    const data = response.data.data
    localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, data.accessToken)
    localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, data.refreshToken)
    return data.accessToken
  } catch {
    return null
  }
}

http.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status ?? 0
    const body = error.response?.data as { code?: number; message?: string } | undefined
    const config = error.config as
      | (Record<string, unknown> & { _retried?: boolean; _fallbackTried?: boolean; headers: Record<string, string> })
      | undefined

    // 主接口域名连不上时，同一请求改用备用域名重试一次。
    // 并发请求里可能只有第一条触发了切换，其余请求仍带着主域名，这里按差异重试。
    if (config && !config._fallbackTried && isTransportFailure(error)) {
      switchToFallback()
      const failedBase = config.baseURL as string | undefined
      if (apiBase !== failedBase) {
        return http.request({ ...config, baseURL: apiBase, _fallbackTried: true } as typeof config)
      }
    }

    if (status === 401 && config && !config._retried) {
      config._retried = true
      refreshing = refreshing ?? refreshAccessToken()
      const token = await refreshing
      refreshing = null
      if (token) {
        config.headers.Authorization = 'Bearer ' + token
        return http.request(config)
      }
      onLogout?.()
    }

    // 未绑定星焰通行证：整页跳去绑定，避免每个页面各报一次错
    if (body?.code === 40305 && !window.location.pathname.startsWith('/bind')) {
      localStorage.setItem('sf.passportBound', '0')
      window.location.replace('/bind')
    }

    const message = body?.message ?? (status === 0 ? '网络不可用' : '请求失败')
    return Promise.reject(new ApiError(message, body?.code ?? 50000, status))
  },
)

export async function getData<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  const response = await http.get<ApiEnvelope<T>>(url, { params })
  return response.data.data
}
export async function postData<T>(url: string, body?: unknown): Promise<T> {
  const response = await http.post<ApiEnvelope<T>>(url, body)
  return response.data.data
}
export async function patchData<T>(url: string, body?: unknown): Promise<T> {
  const response = await http.patch<ApiEnvelope<T>>(url, body)
  return response.data.data
}
export async function putData<T>(url: string, body?: unknown): Promise<T> {
  const response = await http.put<ApiEnvelope<T>>(url, body)
  return response.data.data
}
export async function deleteData<T>(url: string): Promise<T> {
  const response = await http.delete<ApiEnvelope<T>>(url)
  return response.data.data
}
