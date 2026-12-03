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

export const apiBase =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  (import.meta.env.PROD ? PROD_API_BASE : '/api')

const clientDefaults = {
  baseURL: apiBase,
  timeout: 15000,
  headers: { Accept: 'application/json' },
}

export const http = axios.create(clientDefaults)
const loginHttp = axios.create(clientDefaults)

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

// One signal for this document's cloud requests. Once local mode is entered,
// the old document stays isolated until the page loads with the new mode.
const cloudRequests = new AbortController()
onDataModePreferenceChange((mode) => {
  if (mode === 'local') cloudRequests.abort()
})

function checkCloudAllowed(): void {
  if (cloudRequests.signal.aborted || isManualLocalPreferred()) throw new ManualLocalApiError()
}

http.interceptors.request.use((config) => {
  checkCloudAllowed()
  config.signal = cloudRequests.signal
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
  (error: unknown) => {
    checkCloudAllowed()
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
  const hook = manual ? manualLocalReadHook : localReadHook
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

async function writeData<T>(method: WriteMethod, url: string, body?: unknown): Promise<T> {
  const manual = isManualLocalPreferred()
  const hook = manual ? manualLocalWriteHook : localWriteHook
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
    throw normalizeAxiosError(error)
  }
}
