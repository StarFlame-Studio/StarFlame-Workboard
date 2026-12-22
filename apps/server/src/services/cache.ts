import { createSubscriber, publishJson, INVALIDATE_CHANNEL } from './redis.js'

/**
 * 进程内 TTL 缓存：热点读（班级静态数据、用户/设备鉴权）直接命中内存，
 * 写入时通过 invalidate() 清本实例并用 Redis 广播让其它实例一起清。
 * Redis 不可用时退化为「本实例失效 + TTL 兜底」。
 */
interface Entry {
  value: unknown
  expiresAt: number
}

const store = new Map<string, Entry>()
const MAX_ENTRIES = 5000
const inflight = new Map<string, Promise<unknown>>()

/** 合并同一 key 的并发加载（单飞）：同一进程内并发未命中只执行一次 loader */
export function coalesce<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key)
  if (existing) return existing as Promise<T>
  const promise = Promise.resolve()
    .then(loader)
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key)
    })
  inflight.set(key, promise)
  return promise
}

export function getCached<T>(key: string): T | undefined {
  const entry = store.get(key)
  if (!entry) return undefined
  if (entry.expiresAt <= Date.now()) {
    store.delete(key)
    return undefined
  }
  return entry.value as T
}

export function setCached(key: string, value: unknown, ttlMs: number): void {
  if (store.size >= MAX_ENTRIES && !store.has(key)) store.clear()
  store.set(key, { value, expiresAt: Date.now() + ttlMs })
}

export async function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const hit = getCached<T>(key)
  if (hit !== undefined) return hit
  // 同一 key 的并发未命中只执行一次 loader，避免多块大屏同时刷新时重复打库
  return coalesce('cached:' + key, async () => {
    const again = getCached<T>(key)
    if (again !== undefined) return again
    const value = await loader()
    setCached(key, value, ttlMs)
    return value
  })
}

/** 只清本实例（订阅到其它实例的失效广播时使用，避免再次广播） */
export function invalidateLocal(prefix: string): void {
  for (const key of [...store.keys()]) {
    if (key.startsWith(prefix)) store.delete(key)
  }
}

/** 清本实例缓存并广播通知其它实例 */
export function invalidate(prefix: string): void {
  invalidateLocal(prefix)
  void publishJson(INVALIDATE_CHANNEL, prefix)
}

export function invalidateClass(classId: string): void {
  invalidate('class:' + classId + ':')
}

export function invalidateUser(userId: string): void {
  invalidate('user:' + userId)
}

/** 设备令牌校验缓存整体失效（吊销 / 退出登录时调用，代价很小） */
export function invalidateDeviceTokens(): void {
  invalidate('device:tok:')
}

export function invalidateDeviceSettings(deviceId: string): void {
  invalidate('device:settings:' + deviceId)
}

/** 订阅失效广播：其它实例写入后清掉本实例对应缓存 */
export async function initCacheSync(): Promise<void> {
  const sub = await createSubscriber()
  if (!sub) return
  try {
    await sub.subscribe(INVALIDATE_CHANNEL, (message) => {
      if (typeof message !== 'string' || !message) return
      // publishJson 会把前缀序列化成 JSON 字符串，这里需还原；兼容直接发原始前缀的旧实例。
      let prefix: string = message
      try {
        const parsed: unknown = JSON.parse(message)
        if (typeof parsed === 'string') prefix = parsed
      } catch {
        // 非 JSON 消息按原始前缀处理
      }
      if (prefix) invalidateLocal(prefix)
    })
  } catch {
    // 订阅失败不影响本地缓存功能
  }
}
