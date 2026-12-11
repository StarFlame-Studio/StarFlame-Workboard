import { ApiError, getDataExternal } from '@/lib/api'

/**
 * 天气请求的统一入口。
 *
 * 看板上的天气胶囊、实时天气卡、多日天气卡，以及设置页的天气面板会各取一次数据：
 * 同一地区、同一接口在一屏里往往被并发请求两三遍，窗口恢复可见时还会再集体刷一遍。
 * 教室/学校几十台设备共用一个出口 IP 时，很容易撞上后端按 IP 计的限流并返回 429，
 * 表现就是「部分天气数据获取失败」。这里做两件事：
 * 1. 同一 key 的并发请求只打一次，成功后 60 秒内直接复用结果；
 * 2. 429/502/503/504 时按 Retry-After 重试一次，避免一次抖动就丢卡片。
 */
const CACHE_MS = 60_000
const RETRY_MAX_DELAY_MS = 20_000
const RETRYABLE_STATUS = new Set([429, 502, 503, 504])

const cache = new Map<string, { at: number; value: unknown }>()
const inflight = new Map<string, Promise<unknown>>()

function keyOf(path: string, params: Record<string, unknown>): string {
  const keys = Object.keys(params).sort()
  return path + '|' + keys.map((key) => key + '=' + String(params[key])).join('&')
}

function isForced(params: Record<string, unknown>): boolean {
  // 手动刷新会带 fresh=1：必须真的问一次服务器（服务端仍有 60 分钟同地区取数上限）
  return params.fresh === 1 || params.fresh === '1'
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function retryDelay(error: unknown): number {
  if (!(error instanceof ApiError) || !RETRYABLE_STATUS.has(error.status)) return 0
  if (error.retryAfterMs > 0) return Math.min(RETRY_MAX_DELAY_MS, error.retryAfterMs)
  return error.status === 429 ? 5_000 : 1_500
}

async function requestWithRetry<T>(
  path: string,
  params: Record<string, unknown>,
  config?: { timeout?: number },
): Promise<T> {
  try {
    return await getDataExternal<T>(path, params, config)
  } catch (error) {
    const delay = retryDelay(error)
    if (!delay) throw error
    await sleep(delay)
    return getDataExternal<T>(path, params, config)
  }
}

export function fetchWeather<T>(
  path: string,
  params: Record<string, unknown> = {},
  config?: { timeout?: number },
): Promise<T> {
  const key = keyOf(path, params)
  if (!isForced(params)) {
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.value as T)
    const pending = inflight.get(key)
    if (pending) return pending as Promise<T>
  }

  let pending: Promise<T>
  pending = requestWithRetry<T>(path, params, config)
    .then((value) => {
      cache.set(key, { at: Date.now(), value })
      return value
    })
    .finally(() => {
      if (inflight.get(key) === pending) inflight.delete(key)
    })
  inflight.set(key, pending)
  return pending
}

/** 测试用：清掉进程内缓存 */
export function resetWeatherRequestCache(): void {
  cache.clear()
  inflight.clear()
}
