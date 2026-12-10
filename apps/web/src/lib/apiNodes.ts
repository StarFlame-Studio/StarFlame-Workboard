/**
 * 接口节点（主域名 / 备用域名）的选择与延迟测量。
 *
 * 服务器页「接口节点」设置只影响本机：不同设备的网络不一样，所以存 localStorage，
 * 不进云端、也不参与设置同步。模式：
 * - auto：首次启动时测两个节点的 /health 延迟，选最快的作为「所选节点」；
 * - primary / secondary：固定使用对应节点。
 *
 * 运行期的故障切换不在这里：lib/api.ts 负责「所选节点连不上时临时切到另一节点，
 * 每 60 秒回探所选节点，恢复后自动切回」。
 */
export type ApiNodeId = 'primary' | 'secondary'
export type ApiNodeMode = 'auto' | ApiNodeId

export interface ApiNodeLatencies {
  primary: number | null
  secondary: number | null
}

export interface ApiNodeResolved {
  preferred: ApiNodeId
  latencies: ApiNodeLatencies
  measuredAt: number
}

export const API_NODE_BASES: Record<ApiNodeId, string> = {
  primary: 'https://zyapi.starflameleap.com/api',
  secondary: 'https://zyapi.yanhuoyiyou.cn/api',
}

export const API_NODE_HOSTS: Record<ApiNodeId, string> = {
  primary: 'starflameleap.com',
  secondary: 'yanhuoyiyou.cn',
}

export const API_NODE_LABELS: Record<ApiNodeId, string> = {
  primary: '节点 1 · starflameleap.com',
  secondary: '节点 2 · yanhuoyiyou.cn',
}

const MODE_KEY = 'sf.api.node.mode'
const RESOLVED_KEY = 'sf.api.node.resolved'
const PROBE_TIMEOUT_MS = 4000

function getStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readApiNodeMode(): ApiNodeMode {
  const value = getStorage()?.getItem(MODE_KEY)
  return value === 'primary' || value === 'secondary' || value === 'auto' ? value : 'auto'
}

export function writeApiNodeMode(mode: ApiNodeMode): void {
  try {
    getStorage()?.setItem(MODE_KEY, mode)
  } catch {
    // 隐私模式下写不进去，保持内存里的选择即可
  }
}

export function readApiNodeResolved(): ApiNodeResolved | null {
  const raw = getStorage()?.getItem(RESOLVED_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<ApiNodeResolved>
    if (parsed.preferred !== 'primary' && parsed.preferred !== 'secondary') return null
    return {
      preferred: parsed.preferred,
      latencies: {
        primary: typeof parsed.latencies?.primary === 'number' ? parsed.latencies.primary : null,
        secondary: typeof parsed.latencies?.secondary === 'number' ? parsed.latencies.secondary : null,
      },
      measuredAt: typeof parsed.measuredAt === 'number' ? parsed.measuredAt : 0,
    }
  } catch {
    return null
  }
}

export function writeApiNodeResolved(resolved: ApiNodeResolved): void {
  try {
    getStorage()?.setItem(RESOLVED_KEY, JSON.stringify(resolved))
  } catch {
    // 配额错误不影响本次会话
  }
}

/** 当前所选节点：固定模式直接用选择，自动模式用上次测速结果 */
export function preferredApiNode(): ApiNodeId {
  const mode = readApiNodeMode()
  if (mode === 'primary' || mode === 'secondary') return mode
  return readApiNodeResolved()?.preferred ?? 'primary'
}

export function otherApiNode(node: ApiNodeId): ApiNodeId {
  return node === 'primary' ? 'secondary' : 'primary'
}

export function apiNodeBase(node: ApiNodeId): string {
  return API_NODE_BASES[node]
}

/** 测一个节点的 /health 往返耗时（毫秒）；失败或超时返回 null */
export async function probeApiNode(node: ApiNodeId, timeoutMs = PROBE_TIMEOUT_MS): Promise<number | null> {
  if (typeof fetch !== 'function' || typeof AbortController === 'undefined') return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
  try {
    const res = await fetch(apiNodeBase(node) + '/health', { cache: 'no-store', signal: controller.signal })
    if (!res.ok) return null
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started
    return Math.max(0, Math.round(elapsed))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function measureApiNodeLatencies(timeoutMs = PROBE_TIMEOUT_MS): Promise<ApiNodeLatencies> {
  const [primary, secondary] = await Promise.all([
    probeApiNode('primary', timeoutMs),
    probeApiNode('secondary', timeoutMs),
  ])
  return { primary, secondary }
}

/**
 * 自动模式：测速并给出首选节点。
 * 两个都失败时保留当前首选（避免网络抖动把用户切到同样不通的节点）。
 */
export async function resolveAutoApiNode(
  current: ApiNodeId = preferredApiNode(),
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<{ preferred: ApiNodeId; latencies: ApiNodeLatencies }> {
  const latencies = await measureApiNodeLatencies(timeoutMs)
  const { primary, secondary } = latencies
  let preferred = current
  if (primary != null && secondary != null) preferred = secondary < primary ? 'secondary' : 'primary'
  else if (primary != null) preferred = 'primary'
  else if (secondary != null) preferred = 'secondary'
  return { preferred, latencies }
}
