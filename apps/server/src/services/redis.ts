import { randomUUID } from 'node:crypto'
import { createClient } from 'redis'
import { env } from '../env.js'
import { logger } from '../logger.js'

/** 缓存失效广播频道：任一实例写入后通知其它实例清本地缓存 */
export const INVALIDATE_CHANNEL = 'workboard:cache-invalidate'
/** 设备在线状态广播频道：多实例共享「最近活跃 / socket 在线」 */
export const PRESENCE_CHANNEL = 'workboard:presence'
/** 设备指令广播频道：多实例共享断连 / 远程指令 */
export const DEVICE_EVENTS_CHANNEL = 'workboard:device-events'

export type RedisClient = ReturnType<typeof createClient>

/** 当前实例标识：多实例部署时用于去重本实例广播的事件 */
export const INSTANCE_ID = process.env.INSTANCE_ID ?? process.pid + '-' + randomUUID().slice(0, 8)

let client: RedisClient | null = null
let available = false
let initPromise: Promise<boolean> | null = null
// pub/sub 专用连接（缓存失效 / 在线状态 / 设备指令 / Socket.IO 适配器）
let pubsub: RedisClient | null = null
let pubsubAvailable = false

export function isRedisAvailable(): boolean {
  return available && client !== null
}

export function getRedis(): RedisClient | null {
  return available && client ? client : null
}

/** pub/sub 基连接：优先使用共享实时层 Redis，不可用时退回本机缓存 Redis */
function getPubSubBase(): RedisClient | null {
  if (pubsub && pubsubAvailable) return pubsub
  return getRedis()
}

/** 连接 Redis；失败时静默回退到进程内模式，不影响服务启动 */
export function initRedis(): Promise<boolean> {
  if (initPromise) return initPromise
  // REDIS_URL 留空＝显式禁用 Redis，直接走进程内模式（本地开发没装 Redis 时用，省去重连等待）
  if (!env.redisUrl) {
    initPromise = Promise.resolve(false)
    return initPromise
  }
  initPromise = (async () => {
    const c = createClient({
      url: env.redisUrl,
      socket: {
        connectTimeout: 2000,
        reconnectStrategy: (retries) => (retries > 20 ? false : Math.min(retries * 200, 2000)),
      },
    })
    c.on('error', (err) => {
      if (available) logger.warn({ err }, 'redis error')
      available = false
    })
    c.on('ready', () => {
      available = true
    })
    c.on('end', () => {
      available = false
    })
    try {
      await c.connect()
      client = c
      available = true
      if (env.redisPubSubUrl !== env.redisUrl) {
        try {
          const p = createClient({
            url: env.redisPubSubUrl,
            socket: {
              connectTimeout: 2000,
              reconnectStrategy: (retries) => (retries > 20 ? false : Math.min(retries * 200, 2000)),
            },
          })
          p.on('error', () => {
            pubsubAvailable = false
          })
          p.on('ready', () => {
            pubsubAvailable = true
          })
          p.on('end', () => {
            pubsubAvailable = false
          })
          await p.connect()
          pubsub = p
          pubsubAvailable = true
          logger.info('实时层 Redis（REDIS_PUBSUB_URL）已连接')
        } catch (err) {
          logger.warn({ err }, '实时层 Redis 连接失败，回退到本机 Redis')
        }
      } else {
        pubsub = c
        pubsubAvailable = true
      }
      logger.info('Redis 已连接，启用共享限流 / 缓存失效广播 / 实时层适配')
      return true
    } catch (err) {
      logger.warn({ err }, 'Redis 连接失败，回退到进程内模式')
      available = false
      try {
        await c.disconnect()
      } catch {
        // ignore
      }
      return false
    }
  })()
  return initPromise
}

/** 为订阅（pub/sub）单独建一个连接：订阅中的连接不能执行普通命令 */
export async function createSubscriber(): Promise<RedisClient | null> {
  const base = getPubSubBase()
  if (!base) return null
  try {
    const sub = base.duplicate()
    sub.on('error', () => {
      // 订阅连接错误不打印刷屏日志
    })
    await sub.connect()
    return sub
  } catch (err) {
    logger.warn({ err }, 'redis subscriber 创建失败')
    return null
  }
}

export async function publishJson(channel: string, payload: unknown): Promise<void> {
  const c = getPubSubBase()
  if (!c) return
  try {
    await c.publish(channel, JSON.stringify(payload))
  } catch {
    // 广播失败不影响主流程
  }
}

/** 新建一个独立 Redis 连接（供 Socket.IO 适配器等需要独立连接的组件使用） */
export async function createRedisClient(): Promise<RedisClient | null> {
  // initRedis() 已判定 Redis 不可用（或地址留空）时直接返回 null：
  // 独立连接默认会无限重连，而 initSocket() 会 await 这里 —— 没装 Redis 的机器上服务会永远起不来。
  if (!available || !env.redisPubSubUrl) return null
  try {
    const c = createClient({
      url: env.redisPubSubUrl,
      socket: {
        connectTimeout: 2000,
        reconnectStrategy: (retries) => (retries > 2 ? false : 200),
      },
    })
    c.on('error', () => {
      // 独立连接错误不刷屏
    })
    await c.connect()
    return c
  } catch (err) {
    logger.warn({ err }, 'redis 独立连接创建失败')
    return null
  }
}
