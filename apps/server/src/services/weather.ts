import { env } from '../env.js'
import { logger } from '../logger.js'

/** 对外暴露的精简天气字段（和风 weather/now 的子集） */
export interface WeatherNow {
  temp: string
  text: string
  icon: string
  windDir: string
  humidity: string
  /** 风力等级（如「3」） */
  windScale: string
  /** 风速 km/h */
  windSpeed: string
  /** 体感温度 */
  feelsLike: string
  /** 观测时间（ISO） */
  obsTime: string
  /** 气压 hPa */
  pressure: string
}

/** 多日预报里的单天（和风 weather/7d 字段子集） */
export interface WeatherDaily {
  date: string
  tempMax: string
  tempMin: string
  textDay: string
  iconDay: string
  windDirDay: string
  windScaleDay: string
  /** 全天风速 km/h */
  windSpeedDay: string
  /** 相对湿度 % */
  humidity: string
  /** 紫外线指数 */
  uvIndex: string
  /** 日出 / 日落时间 */
  sunrise: string
  sunset: string
  /** 降水量 mm */
  precip: string
}

/** 逐小时预报里的单个小时 */
export interface WeatherHourly {
  time: string
  temp: string
  text: string
  icon: string
  windDir: string
  windSpeed: string
}

/** 实时空气质量 */
export interface WeatherAir {
  aqi: string
  category: string
  pm2p5: string
  pubTime: string
}

export interface WeatherResult {
  data: WeatherNow
  /** 命中缓存（含并发合并与 stale 兜底） */
  cached: boolean
  /** 上游失败时用旧缓存顶上的结果 */
  stale: boolean
}

/**
 * 和风天气免费额度按次计费：同一地区 60 分钟内最多打一次上游。
 * 环境变量只能把间隔调大，不能调小；手动刷新也受这条限制，避免刷爆额度。
 */
const CACHE_TTL_MS = Math.max(60 * 60 * 1000, env.qweather.cacheTtlMs)
/** 上游单次请求超时，避免把接口拖死 */
const REQUEST_TIMEOUT_MS = 8000

/** 每个地区/数据种类最近一次真正请求上游的时间；连失败也不允许 60 分钟内重试 */
const lastUpstreamAt = new Map<string, number>()

function canRequestUpstream(key: string, now: number): boolean {
  const last = lastUpstreamAt.get(key)
  return last === undefined || now - last >= CACHE_TTL_MS
}

const cache = new Map<string, { at: number; data: WeatherNow }>()
/** 同一城市的并发请求合并成一次上游调用，防止缓存穿透时打爆额度 */
const inflight = new Map<string, Promise<WeatherNow>>()

/** 预报/空气质量的缓存，key 形如 `daily:101010100`，与实况分开存 */
const detailCache = new Map<string, { at: number; data: unknown }>()
const detailInflight = new Map<string, Promise<unknown>>()

interface QweatherNowPayload {
  code?: string
  now?: Record<string, unknown>
}

interface QweatherDailyPayload {
  code?: string
  daily?: Array<Record<string, unknown>>
}

interface QweatherHourlyPayload {
  code?: string
  hourly?: Array<Record<string, unknown>>
}

interface QweatherAirPayload {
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
    windScale: pick(body.now, 'windScale'),
    windSpeed: pick(body.now, 'windSpeed'),
    feelsLike: pick(body.now, 'feelsLike'),
    obsTime: pick(body.now, 'obsTime'),
    pressure: pick(body.now, 'pressure'),
  }
  if (!data.temp || !data.text) throw new Error('上游返回缺少 temp/text')
  return data
}

/**
 * 读取某城市的实况天气：优先内存缓存（60 分钟），未命中才请求和风；
 * 上游失败、额度用尽或 60 分钟内已取过时，只要存在旧缓存就返回旧数据，避免看板整块变空。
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

  // 60 分钟窗口内已经打过上游：有旧数据就用旧数据，没有就报错，不再消耗额度
  if (!canRequestUpstream(locationId, now)) {
    if (hit) return { data: hit.data, cached: true, stale: true }
    throw new Error('和风天气同一地区 60 分钟内只取一次')
  }
  lastUpstreamAt.set(locationId, now)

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

async function fetchQweather(path: string, locationId: string): Promise<Record<string, unknown>> {
  if (!env.qweather.apiKey) throw new Error('QWEATHER_API_KEY 未配置')

  const url = new URL(env.qweather.apiHost + path)
  url.searchParams.set('location', locationId)
  url.searchParams.set('key', env.qweather.apiKey)

  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error('上游 HTTP ' + response.status)
  return (await response.json()) as Record<string, unknown>
}

/**
 * 带缓存和并发合并的通用读取：同一 key 在 TTL 内只打一次上游；
 * 上游失败或 60 分钟内已取过时若有旧缓存就顶上，避免天气卡整块变空。
 */
async function cachedDetail<T>(key: string, load: () => Promise<T>): Promise<{ data: T; cached: boolean; stale: boolean }> {
  const now = Date.now()
  const hit = detailCache.get(key)
  if (hit && now - hit.at < CACHE_TTL_MS) {
    return { data: hit.data as T, cached: true, stale: false }
  }

  const running = detailInflight.get(key)
  if (running) {
    try {
      return { data: (await running) as T, cached: true, stale: false }
    } catch {
      // 并发失败继续往下，可能还有旧缓存
    }
  }

  if (!canRequestUpstream(key, now)) {
    if (hit) return { data: hit.data as T, cached: true, stale: true }
    throw new Error('和风天气同一地区 60 分钟内只取一次')
  }
  lastUpstreamAt.set(key, now)

  const task = load()
  detailInflight.set(key, task)
  try {
    const data = await task
    detailCache.set(key, { at: Date.now(), data })
    return { data, cached: false, stale: false }
  } catch (error) {
    if (hit) {
      logger.warn(
        { key, ageMs: Date.now() - hit.at, err: error instanceof Error ? error.message : error },
        '和风预报请求失败，返回旧缓存',
      )
      return { data: hit.data as T, cached: true, stale: true }
    }
    logger.warn({ key, err: error instanceof Error ? error.message : error }, '和风预报请求失败且无缓存可用')
    throw error
  } finally {
    if (detailInflight.get(key) === task) detailInflight.delete(key)
  }
}

/**
 * 多日预报：用 /v7/weather/7d 取回 7 天再截取，这样卡片既能显示今天，
 * 也能显示「往后三天」而不用再请求一次；调用方决定要几天。
 */
export async function getDailyForecast(
  locationId: string,
  days: number,
): Promise<{ data: WeatherDaily[]; cached: boolean; stale: boolean }> {
  const result = await cachedDetail('daily:' + locationId, async () => {
    const body = (await fetchQweather('/v7/weather/7d', locationId)) as QweatherDailyPayload
    if (body.code !== '200' || !Array.isArray(body.daily)) throw new Error('上游返回 code=' + (body.code ?? 'unknown'))
    return body.daily.map((day) => ({
      date: pick(day, 'fxDate'),
      tempMax: pick(day, 'tempMax'),
      tempMin: pick(day, 'tempMin'),
      textDay: pick(day, 'textDay'),
      iconDay: pick(day, 'iconDay'),
      windDirDay: pick(day, 'windDirDay'),
      windScaleDay: pick(day, 'windScaleDay'),
      windSpeedDay: pick(day, 'windSpeedDay'),
      humidity: pick(day, 'humidity'),
      uvIndex: pick(day, 'uvIndex'),
      sunrise: pick(day, 'sunrise'),
      sunset: pick(day, 'sunset'),
      precip: pick(day, 'precip'),
    }))
  })
  return { ...result, data: result.data.slice(0, days) }
}

/** 逐小时预报：未来 24 小时，调用方按需截取前几个小时 */
export async function getHourlyForecast(
  locationId: string,
  hours: number,
): Promise<{ data: WeatherHourly[]; cached: boolean; stale: boolean }> {
  const result = await cachedDetail('hourly:' + locationId, async () => {
    const body = (await fetchQweather('/v7/weather/24h', locationId)) as QweatherHourlyPayload
    if (body.code !== '200' || !Array.isArray(body.hourly)) throw new Error('上游返回 code=' + (body.code ?? 'unknown'))
    return body.hourly.map((hour) => ({
      time: pick(hour, 'fxTime'),
      temp: pick(hour, 'temp'),
      text: pick(hour, 'text'),
      icon: pick(hour, 'icon'),
      windDir: pick(hour, 'windDir'),
      windSpeed: pick(hour, 'windSpeed'),
    }))
  })
  return { ...result, data: result.data.slice(0, hours) }
}

/** 实时空气质量：AQI 与等级（优/良/轻度污染…） */
export async function getAirNow(locationId: string): Promise<{ data: WeatherAir; cached: boolean; stale: boolean }> {
  return cachedDetail('air:' + locationId, async () => {
    const body = (await fetchQweather('/v7/air/now', locationId)) as QweatherAirPayload
    if (body.code !== '200' || !body.now) throw new Error('上游返回 code=' + (body.code ?? 'unknown'))
    const now = body.now
    return {
      aqi: pick(now, 'aqi'),
      category: pick(now, 'category'),
      pm2p5: pick(now, 'pm2p5'),
      pubTime: pick(now, 'pubTime'),
    }
  })
}
