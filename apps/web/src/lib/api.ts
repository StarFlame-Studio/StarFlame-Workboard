import axios from 'axios'
import { DEVICE_TOKEN_STORAGE_KEY, ERROR_CODE, HEADER_DEVICE_TOKEN } from '@starflame/shared'
import { isManualLocalPreferred, onDataModePreferenceChange } from './dataModePreference'
import { pushDiagnostic } from './diagnostics'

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

/**
 * 当前生效的接口地址。导出为 let 是为了让 ESM 活绑定把切换结果同步给
 * realtime / 健康探测等直接拼 URL 的模块。
 */
export let apiBase = configuredBase
let usingFallback = false

const apiBaseListeners = new Set<(base: string) => void>()

/** 接口域名在「主域名 ↔ 备用域名」之间切换时触发 */
export function onApiBaseChange(listener: (base: string) => void): () => void {
  apiBaseListeners.add(listener)
  return () => apiBaseListeners.delete(listener)
}

export function isUsingFallbackApi(): boolean {
  return usingFallback
}

function setApiBase(next: string): void {
  if (apiBase === next) return
  apiBase = next
  for (const fn of apiBaseListeners) {
    try {
      fn(next)
    } catch {
      // 单个监听器异常不影响其他
    }
  }
}

function canUseFallback(): boolean {
  return configuredBase === PROD_API_BASE && !usingFallback
}

/**
 * 判断一次失败是不是「域名/网络层连不上」（而不是服务端返回了错误码）。
 * 只有这种情况才值得切到备用域名——两个域名背后是同一台服务器，
 * 5xx 说明后端本身有问题，换域名没有意义。
 */
function isTransportFailure(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  // 拿到响应说明域名是通的（哪怕 4xx/5xx），换个域名也没用
  if (error.response) return false
  // 本地模式切换时主动取消的请求不算故障
  return error.code !== 'ERR_CANCELED'
}

/** 切到备用域名；返回是否切换成功 */
function switchToFallback(reason: string): boolean {
  if (!canUseFallback()) return false
  usingFallback = true
  setApiBase(PROD_API_FALLBACK)
  pushDiagnostic('warn', 'api', `主接口域名不可用（${reason}），已切换到备用域名`)
  return true
}

/** 主域名恢复后切回来（由健康探测调用） */
function switchToPrimary(): boolean {
  if (!usingFallback) return false
  usingFallback = false
  setApiBase(PROD_API_BASE)
  pushDiagnostic('info', 'api', '主接口域名已恢复，切回主域名')
  return true
}

let healthTimer: number | undefined
let healthProbe: AbortController | null = null

async function probePrimaryHealth(timeout = 4000): Promise<boolean> {
  if (configuredBase !== PROD_API_BASE) return false
  const controller = new AbortController()
  healthProbe?.abort()
  healthProbe = controller
  const timer = window.setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(PROD_API_BASE + '/health', { cache: 'no-store', signal: controller.signal })
    return res.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
    if (healthProbe === controller) healthProbe = null
  }
}

/**
 * 启动时探测一次主域名；用备用域名期间每 60 秒回探，恢复后自动切回。
 * 探测失败不会影响主流程——真正的请求会在失败时各自触发切换。
 */
export function startApiBaseWatchdog(): void {
  if (configuredBase !== PROD_API_BASE) return
  void (async () => {
    if (await probePrimaryHealth()) return
    switchToFallback('健康探测失败')
  })()
  if (healthTimer !== undefined) return
  healthTimer = window.setInterval(() => {
    if (!usingFallback) return
    void (async () => {
      if (await probePrimaryHealth()) switchToPrimary()
    })()
  }, 60000)
}

const clientDefaults = {
  baseURL: apiBase,
  timeout: 15000,
  headers: { Accept: 'application/json' },
}

export const http = axios.create(clientDefaults)
const loginHttp = axios.create(clientDefaults)

// 绑定登录也走当前生效的接口域名，主域名不可用时同样要能降级
loginHttp.interceptors.request.use((config) => {
  config.baseURL = apiBase
  return config
})

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly status: number,
    readonly isConnectionFailure = status >= 500 && status < 600,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export class ManualLocalApiError extends ApiError {
  constructor() {
    super('本地模式下此操作不可访问星焰服务器', ERROR_CODE.INTERNAL, 0)
    this.name = 'ManualLocalApiError'
  }
}

export function isServerConnectionError(error: unknown): boolean {
  return error instanceof ApiError && error.isConnectionFailure
}

function normalizeAxiosError(error: unknown): unknown {
  if (!axios.isAxiosError(error)) return error
  const status = error.response?.status ?? 0
  const body = error.response?.data as { code?: number; message?: string } | undefined
  const disconnected = status === 0 && ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(error.code ?? '')
  const message = body?.message ?? (disconnected ? '网络不可用，请检查网络后重试' : '请求失败，请稍后重试')
  return new ApiError(message, body?.code ?? ERROR_CODE.INTERNAL, status, disconnected || (status >= 500 && status < 600))
}

// One signal for this document's cloud requests. Entering local mode aborts the
// in-flight cloud batch; switching back to cloud mode must rebuild the signal,
// otherwise every later cloud request in this document is rejected forever.
let cloudRequests = new AbortController()
onDataModePreferenceChange((mode) => {
  if (mode === 'local') {
    cloudRequests.abort()
    return
  }
  if (cloudRequests.signal.aborted) cloudRequests = new AbortController()
})

/**
 * 手动本地模式下回放待同步队列时的临时旁路：
 * 队列里的改动本来就是「联上网就该推上去」的，不能被本地模式门禁挡住。
 */
let manualLocalBypass = false

export function setManualLocalBypass(value: boolean): void {
  manualLocalBypass = value
}

function checkCloudAllowed(): void {
  if (cloudRequests.signal.aborted) throw new ManualLocalApiError()
  if (isManualLocalPreferred() && !manualLocalBypass) throw new ManualLocalApiError()
}

http.interceptors.request.use((config) => {
  checkCloudAllowed()
  // apiBase 可能因主域名不可用而切换到备用域名，每次请求都取当前值
  config.baseURL = apiBase
  // 调用方显式传入 signal 时（如天气这类公共数据请求）不要覆盖成本页共享的本地模式信号
  config.signal ??= cloudRequests.signal
  const token = localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)
  if (token) config.headers[HEADER_DEVICE_TOKEN] = token
  return config
})

export type LocalWriteHook = (method: WriteMethod, url: string, body: unknown) => Promise<unknown>
/** 返回 undefined 表示不接管 */
export type LocalReadHook = (url: string, params?: Record<string, unknown>) => unknown

type WriteMethod = 'post' | 'put' | 'patch' | 'delete'

/** 任意云端请求成功即认为服务器可达（供自动缓存离线快速恢复） */
let reachableHook: (() => void) | null = null
let localWriteHook: LocalWriteHook | null = null
let localReadHook: LocalReadHook | null = null
let manualLocalWriteHook: LocalWriteHook | null = null
let manualLocalReadHook: LocalReadHook | null = null

/** 在线读取成功后的旁路回调，用于把集合响应存一份给离线模式用 */
export type ReadNoteHook = (url: string, params: Record<string, unknown> | undefined, data: unknown) => void
let readNoteHook: ReadNoteHook | null = null

export function setReachableHook(hook: (() => void) | null): void {
  reachableHook = hook
}

export function setReadNoteHook(hook: ReadNoteHook | null): void {
  readNoteHook = hook
}

export function setLocalWriteHook(hook: LocalWriteHook | null): void {
  localWriteHook = hook
}

export function setLocalReadHook(hook: LocalReadHook | null): void {
  localReadHook = hook
}

export function setManualLocalWriteHook(hook: LocalWriteHook | null): void {
  manualLocalWriteHook = hook
}

export function setManualLocalReadHook(hook: LocalReadHook | null): void {
  manualLocalReadHook = hook
}

function isBoardWrite(url: string): boolean {
  return url.startsWith('/board/') && url !== '/board/bootstrap'
}

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler
}

http.interceptors.response.use(
  (response) => {
    checkCloudAllowed()
    try {
      reachableHook?.()
    } catch {
      // 可达性回调失败不影响请求
    }
    return response
  },
  async (error: unknown) => {
    checkCloudAllowed()
    const raw = error as { config?: { _fallbackTried?: boolean; baseURL?: string } & Record<string, unknown> }
    // 主接口域名连不上时，同一请求改用备用域名重试一次。
    // 并发请求里可能只有第一条触发了切换，其余请求的 baseURL 还是主域名，
    // 所以这里比对「失败时用的域名」和「当前域名」，只要不一致就重试。
    if (!raw.config?._fallbackTried && isTransportFailure(error)) {
      switchToFallback('请求失败')
      const failedBase = raw.config?.baseURL
      if (apiBase !== failedBase) {
        const retryConfig = { ...raw.config, baseURL: apiBase, _fallbackTried: true }
        const response = await http.request(retryConfig)
        try {
          reachableHook?.()
        } catch {
          // 同上
        }
        return response
      }
    }
    const failure = normalizeAxiosError(error)
    if (failure instanceof ApiError) {
      const config = (error as { config?: { method?: string; url?: string } }).config
      const method = (config?.method ?? 'get').toUpperCase()
      pushDiagnostic('error', 'api', `${method} ${config?.url ?? '?'} → ${failure.status || '网络'} ${failure.message}`)
    }
    if (failure instanceof ApiError && failure.status === 401) onUnauthorized?.()
    throw failure
  },
)

export async function getData<T>(
  url: string,
  params?: Record<string, unknown>,
  config?: { timeout?: number },
): Promise<T> {
  const manual = isManualLocalPreferred()
  // 本地读钩子只有一个实现：手动本地模式与自动离线模式都指向同一份快照读取逻辑，
  // 避免此前「manual 钩子从未注册 → 手动本地模式下读请求全部抛出」的问题。
  const hook = manual ? (manualLocalReadHook ?? localReadHook) : localReadHook
  const local = hook?.(url, params)
  if (local !== undefined) return local as T
  checkCloudAllowed()
  const response = await http.get<ApiEnvelope<T>>(url, { params, ...config })
  checkCloudAllowed()
  try {
    readNoteHook?.(url, params, response.data.data)
  } catch {
    // 缓存旁路失败不影响主流程
  }
  return response.data.data
}

/**
 * 只可能来自公网、且与班级数据无关的公共信息（天气等）。
 *
 * 这类请求不能被本地数据模式的门禁拦下，也不能复用本页那个会被本地模式
 * abort 的共享信号：否则用户进过一次本地模式后，天气搜索会一直提示失败。
 */
export async function getDataExternal<T>(
  url: string,
  params?: Record<string, unknown>,
  config?: { timeout?: number },
): Promise<T> {
  const previous = manualLocalBypass
  manualLocalBypass = true
  try {
    const response = await http.get<ApiEnvelope<T>>(url, {
      params,
      ...config,
      signal: new AbortController().signal,
    })
    return response.data.data
  } finally {
    manualLocalBypass = previous
  }
}

async function writeData<T>(method: WriteMethod, url: string, body?: unknown): Promise<T> {
  const manual = isManualLocalPreferred()
  // 同上：手动本地模式与自动离线模式共用同一套本地写入实现
  const hook = manual ? (manualLocalWriteHook ?? localWriteHook) : localWriteHook
  if (hook && isBoardWrite(url)) return (await hook(method, url, body)) as T
  return sendCloudWrite<T>(method, url, body)
}

async function sendCloudWrite<T>(method: WriteMethod, url: string, body?: unknown): Promise<T> {
  checkCloudAllowed()
  const response = await http.request<ApiEnvelope<T>>({ method, url, data: body })
  checkCloudAllowed()
  return response.data.data
}

export function postData<T>(url: string, body?: unknown): Promise<T> {
  return writeData<T>('post', url, body)
}

export function putData<T>(url: string, body?: unknown): Promise<T> {
  return writeData<T>('put', url, body)
}

export function patchData<T>(url: string, body?: unknown): Promise<T> {
  return writeData<T>('patch', url, body)
}

export function deleteData<T>(url: string): Promise<T> {
  return writeData<T>('delete', url)
}

/** 回放单条自动缓存写入，跳过该条请求的缓存钩子并保留手动本地隔离。 */
export async function replayCacheWrite<T>(method: WriteMethod, url: string, body?: unknown): Promise<T> {
  checkCloudAllowed()
  if (!isBoardWrite(url)) throw new TypeError('Invalid cache replay endpoint')
  return sendCloudWrite<T>(method, url, body)
}

/** 用户主动提交云端绑定表单时唯一的例外。 */
export async function postCloudLogin<T>(body: unknown): Promise<T> {
  try {
    const response = await loginHttp.post<ApiEnvelope<T>>('/device/login', body)
    return response.data.data
  } catch (error) {
    if (isTransportFailure(error)) {
      switchToFallback('登录请求失败')
      try {
        const retry = await loginHttp.post<ApiEnvelope<T>>('/device/login', body)
        return retry.data.data
      } catch (retryError) {
        throw normalizeAxiosError(retryError)
      }
    }
    throw normalizeAxiosError(error)
  }
}
