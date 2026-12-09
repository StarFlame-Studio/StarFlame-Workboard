import { env } from '../env.js'
import { logger } from '../logger.js'

/** 对外暴露的精简天气字段（和风 weather/now 的子集） */
export interface WeatherNow {
  temp: string
  text: string
  icon: string
  windDir: string
  humidity: string
}

export interface WeatherResult {
  data: WeatherNow
  /** 命中缓存（含并发合并与 stale 兜底） */
  cached: boolean
  /** 上游失败时用旧缓存顶上的结果 */
  stale: boolean
}

/** 和风天气免费额度按次计费：30 分钟内同一城市只打一次上游（可用环境变量覆盖） */
const CACHE_TTL_MS = env.qweather.cacheTtlMs
/** 上游单次请求超时，避免把接口拖死 */
const REQUEST_TIMEOUT_MS = 8000

const cache = new Map<string, { at: number; data: WeatherNow }>()
/** 同一城市的并发请求合并成一次上游调用，防止缓存穿透时打爆额度 */
const inflight = new Map<string, Promise<WeatherNow>>()

interface QweatherNowPayload {
  code?: string
  now?: Record<string, unknown>
}

function pick(source: Record<string, unknown>, key: string): string {
  const value = source[key]
  return typeof value === 'string' ? value : ''
}

async function requestNow(locationId: string): Promise<WeatherNow> {
  if (!env.qweather.apiKey) throw new Error('QWEATHER_API_KEY 未配置')

  const url = new URL(env.qweather.apiHost + '/v7/weather/now')
  url.searchParams.set('location', locationId)
  url.searchParams.set('key', env.qweather.apiKey)

  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error('上游 HTTP ' + response.status)

  const body = (await response.json()) as QweatherNowPayload
  if (body.code !== '200' || !body.now) throw new Error('上游返回 code=' + (body.code ?? 'unknown'))

  const data: WeatherNow = {
    temp: pick(body.now, 'temp'),
    text: pick(body.now, 'text'),
    icon: pick(body.now, 'icon'),
    windDir: pick(body.now, 'windDir'),
    humidity: pick(body.now, 'humidity'),
  }
  if (!data.temp || !data.text) throw new Error('上游返回缺少 temp/text')
  return data
}

/**
 * 读取某城市的实况天气：优先内存缓存（30 分钟），未命中才请求和风；
 * 上游失败或额度用尽时，只要存在旧缓存就返回旧数据，避免看板整块变空。
 */
export async function getNowWeather(locationId: string): Promise<WeatherResult> {
  const now = Date.now()
  const hit = cache.get(locationId)
  if (hit && now - hit.at < CACHE_TTL_MS) {
    return { data: hit.data, cached: true, stale: false }
  }

  const running = inflight.get(locationId)
  if (running) {
    try {
      return { data: await running, cached: true, stale: false }
    } catch {
      // 并发请求失败时继续往下走：可能还有旧缓存可兜底
    }
  }

  const task = requestNow(locationId)
  inflight.set(locationId, task)
  try {
    const data = await task
    cache.set(locationId, { at: Date.now(), data })
    return { data, cached: false, stale: false }
  } catch (error) {
    const stale = cache.get(locationId)
    if (stale) {
      logger.warn(
        { locationId, ageMs: Date.now() - stale.at, err: error instanceof Error ? error.message : error },
        '和风天气请求失败，返回旧缓存',
      )
      return { data: stale.data, cached: true, stale: true }
    }
    logger.warn(
      { locationId, err: error instanceof Error ? error.message : error },
      '和风天气请求失败且无缓存可用',
    )
    throw error
  } finally {
    if (inflight.get(locationId) === task) inflight.delete(locationId)
  }
}
