import axios from 'axios'
import { DEVICE_TOKEN_STORAGE_KEY, ERROR_CODE, HEADER_DEVICE_TOKEN } from '@starflame/shared'
import { isManualLocalPreferred, onDataModePreferenceChange } from './dataModePreference'
import { pushDiagnostic } from './diagnostics'
import {
  API_NODE_BASES,
  API_NODE_LABELS,
  measureApiNodeLatencies,
  otherApiNode,
  preferredApiNode,
  readApiNodeMode,
  readApiNodeResolved,
  resolveAutoApiNode,
  writeApiNodeMode,
  writeApiNodeResolved,
  type ApiNodeId,
  type ApiNodeLatencies,
  type ApiNodeMode,
  type ApiNodeResolved,
} from './apiNodes'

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
/** 只有线上构建（基址是主域名）才在节点间切换；dev 走 vite 代理不参与 */
const nodeSwitchingEnabled = configuredBase === PROD_API_BASE
let nodeMode: ApiNodeMode = readApiNodeMode()
let activeNode: ApiNodeId = preferredApiNode()
let nodeSwitchReason = ''
if (nodeSwitchingEnabled) apiBase = API_NODE_BASES[activeNode]

const apiBaseListeners = new Set<(base: string) => void>()

export interface ApiNodeState {
  mode: ApiNodeMode
  active: ApiNodeId
  preferred: ApiNodeId
  latencies: ApiNodeLatencies
  measuredAt: number
  temporarilySwitched: boolean
  reason: string
  enabled: boolean
}

/** 设置页「接口节点」展示用：当前节点、首选节点、双节点延迟与临时切换状态 */
export function apiNodeState(): ApiNodeState {
  const resolved = readApiNodeResolved()
  const preferred = nodeSwitchingEnabled ? preferredApiNode() : activeNode
  return {
    mode: nodeMode,
    active: activeNode,
    preferred,
    latencies: resolved?.latencies ?? { primary: null, secondary: null },
    measuredAt: resolved?.measuredAt ?? 0,
    temporarilySwitched: nodeSwitchingEnabled && activeNode !== preferred,
    reason: nodeSwitchReason,
    enabled: nodeSwitchingEnabled,
  }
}

/** 接口域名在两个节点之间切换时触发 */
export function onApiBaseChange(listener: (base: string) => void): () => void {
  apiBaseListeners.add(listener)
  return () => apiBaseListeners.delete(listener)
}

export function isUsingFallbackApi(): boolean {
  return nodeSwitchingEnabled && activeNode !== preferredApiNode()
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

function applyNode(node: ApiNodeId, reason: string): void {
  activeNode = node
  nodeSwitchReason = reason
  setApiBase(API_NODE_BASES[node])
}

/** 首选节点连不上时临时切到另一节点；已在备用节点上时不再来回切 */
function switchToOtherNode(reason: string): boolean {
  if (!nodeSwitchingEnabled) return false
  const preferred = preferredApiNode()
  if (activeNode !== preferred) return false
  applyNode(otherApiNode(activeNode), reason)
  pushDiagnostic('warn', 'api', `${API_NODE_LABELS[preferred]} 不可用（${reason}），已临时切换到另一节点`)
  return true
}

/** 首选节点恢复后切回 */
function switchToPreferredNode(): boolean {
  if (!nodeSwitchingEnabled) return false
  const preferred = preferredApiNode()
  if (activeNode === preferred) return false
  applyNode(preferred, '')
  pushDiagnostic('info', 'api', `${API_NODE_LABELS[preferred]} 已恢复，切回首选节点`)
  return true
}

async function probeNodeHealth(node: ApiNodeId, timeout = 4000): Promise<boolean> {
  if (!nodeSwitchingEnabled) return false
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(API_NODE_BASES[node] + '/health', { cache: 'no-store', signal: controller.signal })
    return res.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * 判断一次失败是不是「域名/网络层连不上」（而不是服务端返回了错误码）。
 * 只有这种情况才值得切到另一个接口节点——两个节点背后是同一套服务，
 * 5xx 说明后端本身有问题，换节点没有意义。
 */
function isTransportFailure(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  if (error.response) return false
  return error.code !== 'ERR_CANCELED'
}

function resolvedFor(preferred: ApiNodeId, latencies: ApiNodeLatencies): ApiNodeResolved {
  return { preferred, latencies, measuredAt: Date.now() }
}

/**
 * 设置页进入/手动刷新时调用：测两个节点延迟，自动模式据此选首选节点，
 * 固定模式保持用户所选。测速结果写入 localStorage 供下次启动使用。
 */
export async function measureApiNodes(): Promise<ApiNodeState> {
  if (!nodeSwitchingEnabled) return apiNodeState()
  const latencies = await measureApiNodeLatencies()
  nodeMode = readApiNodeMode()
  const preferred: ApiNodeId =
    nodeMode === 'auto' ? (preferredFromLatencies(latencies) ?? preferredApiNode()) : nodeMode
  writeApiNodeResolved(resolvedFor(preferred, latencies))
  applyNode(preferred, '')
  return apiNodeState()
}

/** 设置页切换模式后调用：固定模式立即生效，自动模式先测速再选最快 */
export async function applyApiNodeMode(mode: ApiNodeMode): Promise<ApiNodeState> {
  writeApiNodeMode(mode)
  nodeMode = mode
  if (!nodeSwitchingEnabled) return apiNodeState()
  if (mode === 'auto') {
    const latencies = await measureApiNodeLatencies()
    const preferred = preferredFromLatencies(latencies) ?? preferredApiNode()
    writeApiNodeResolved(resolvedFor(preferred, latencies))
    applyNode(preferred, '')
  } else {
    const resolved = readApiNodeResolved()
    writeApiNodeResolved(
      resolvedFor(mode, resolved?.latencies ?? { primary: null, secondary: null }),
    )
    applyNode(mode, '')
  }
  return apiNodeState()
}

function preferredFromLatencies(latencies: ApiNodeLatencies): ApiNodeId | null {
  const { primary, secondary } = latencies
  if (primary != null && secondary != null) return secondary < primary ? 'secondary' : 'primary'
  if (primary != null) return 'primary'
  if (secondary != null) return 'secondary'
  return null
}

let healthTimer: number | undefined

/**
 * 启动时按节点设置生效：自动模式首次启动测速选最快；首选节点健康探测失败时
 * 临时切到另一节点，之后每 60 秒回探，恢复后自动切回。
 * 探测失败不影响主流程——真正的请求失败也会触发同样的临时切换。
 */
export function startApiBaseWatchdog(): void {
  if (!nodeSwitchingEnabled) return
  void (async () => {
    nodeMode = readApiNodeMode()
    if (nodeMode === 'auto' && !readApiNodeResolved()) {
      const resolved = await resolveAutoApiNode(activeNode)
      writeApiNodeResolved(resolvedFor(resolved.preferred, resolved.latencies))
    }
    applyNode(preferredApiNode(), '')
    if (!(await probeNodeHealth(activeNode))) switchToOtherNode('健康探测失败')
  })()
  if (healthTimer !== undefined) return
  healthTimer = window.setInterval(() => {
    if (!nodeSwitchingEnabled) return
    const preferred = preferredApiNode()
    if (activeNode === preferred) return
    void (async () => {
      if (await probeNodeHealth(preferred)) switchToPreferredNode()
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
    /** 429 等响应里的 Retry-After（毫秒）；0 表示服务器没给 */
    readonly retryAfterMs = 0,
    /** 底层 axios 错误码（ERR_NETWORK / ECONNABORTED / ERR_CANCELED…），用于给用户更准确的原因 */
    readonly causeCode = '',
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
  const retryAfterHeader = (error.response?.headers as Record<string, unknown> | undefined)?.['retry-after']
  const retrySeconds = Number(Array.isArray(retryAfterHeader) ? retryAfterHeader[0] : retryAfterHeader)
  const retryAfterMs = Number.isFinite(retrySeconds) && retrySeconds > 0 ? Math.round(retrySeconds * 1000) : 0
  return new ApiError(
    message,
    body?.code ?? ERROR_CODE.INTERNAL,
    status,
    disconnected || (status >= 500 && status < 600),
    retryAfterMs,
    error.code ?? '',
  )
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
      switchToOtherNode('请求失败')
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

async function sendCloudWrite<T>(
  method: WriteMethod,
  url: string,
  body?: unknown,
  options?: { keepalive?: boolean },
): Promise<T> {
  checkCloudAllowed()
  const response = await http.request<ApiEnvelope<T>>({
    method,
    url,
    data: body,
    ...(options?.keepalive ? { keepalive: true } : {}),
  })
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

/** 页面隐藏/卸载时使用：浏览器会尽量把请求发完，不随页面销毁立即取消 */
export function patchDataKeepalive<T>(url: string, body?: unknown): Promise<T> {
  const manual = isManualLocalPreferred()
  const hook = manual ? (manualLocalWriteHook ?? localWriteHook) : localWriteHook
  if (hook && isBoardWrite(url)) return (async () => (await hook('patch', url, body)) as T)()
  return sendCloudWrite<T>('patch', url, body, { keepalive: true })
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
      switchToOtherNode('登录请求失败')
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
