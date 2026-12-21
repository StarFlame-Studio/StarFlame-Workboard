import type { NextFunction, Request, Response } from 'express'
import { ERROR_CODE } from '@starflame/shared'
import { HttpError } from '../lib/http.js'
import { getRedis } from '../services/redis.js'

interface Bucket {
  count: number
  resetAt: number
}

const buckets = new Map<string, Bucket>()
let lastSweep = 0

function sweep(now: number): void {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
}

export function clientIp(req: Request): string {
  const cf = req.headers['cf-connecting-ip']
  if (typeof cf === 'string' && cf.trim()) return cf.trim()
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0]!.trim()
  return req.ip ?? req.socket.remoteAddress ?? 'unknown'
}

export interface RateLimitOptions {
  name: string
  windowMs: number
  max: number
}

/** Redis 原子计数：首次计数时设置过期时间，返回 [count, pttlMs] */
const FIXED_WINDOW_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return {c, ttl}
`

function setRateHeaders(res: Response, max: number, remaining: number, resetAt: number): void {
  res.setHeader('X-RateLimit-Limit', String(max))
  res.setHeader('X-RateLimit-Remaining', String(remaining))
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)))
}

function tooMany(res: Response, next: NextFunction, resetAt: number, now: number): void {
  const retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000))
  res.setHeader('Retry-After', String(retryAfter))
  next(new HttpError(429, ERROR_CODE.RATE_LIMITED, '请求过于频繁，请 ' + retryAfter + ' 秒后重试'))
}

/** 进程内固定窗口：Redis 不可用时的兜底，保证限流永远生效 */
function memoryLimit(
  name: string,
  who: string,
  max: number,
  windowMs: number,
  res: Response,
  next: NextFunction,
): void {
  const now = Date.now()
  sweep(now)
  const key = name + '|' + who
  let bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs }
    buckets.set(key, bucket)
  }
  bucket.count += 1
  const remaining = Math.max(0, max - bucket.count)
  setRateHeaders(res, max, remaining, bucket.resetAt)
  if (bucket.count > max) {
    tooMany(res, next, bucket.resetAt, now)
    return
  }
  next()
}

export function rateLimit(options: RateLimitOptions) {
  const { name, windowMs, max } = options
  return (req: Request, res: Response, next: NextFunction): void => {
    const who = req.user?.id ?? req.device?.id ?? clientIp(req)
    const redis = getRedis()
    if (!redis) {
      memoryLimit(name, who, max, windowMs, res, next)
      return
    }
    const key = 'rl:' + name + '|' + who
    redis
      .eval(FIXED_WINDOW_SCRIPT, { keys: [key], arguments: [String(windowMs)] })
      .then((reply) => {
        const [countRaw, ttlRaw] = reply as unknown as [number, number]
        const count = Number(countRaw ?? 0)
        const ttl = Number(ttlRaw ?? 0)
        const resetAt = Date.now() + (ttl > 0 ? ttl : windowMs)
        const remaining = Math.max(0, max - count)
        setRateHeaders(res, max, remaining, resetAt)
        if (count > max) {
          tooMany(res, next, resetAt, Date.now())
          return
        }
        next()
      })
      .catch(() => {
        // Redis 抖动/断开：降级到进程内限流，不阻塞请求
        memoryLimit(name, who, max, windowMs, res, next)
      })
  }
}

export const loginLimiter = rateLimit({ name: 'auth.login', windowMs: 60_000, max: 5 })
export const bindLimiter = rateLimit({ name: 'device.login', windowMs: 60_000, max: 10 })
/** 注册：同一 IP 每小时最多 5 次 */
export const registerLimiter = rateLimit({ name: 'auth.register', windowMs: 3_600_000, max: 5 })
export const readLimiter = rateLimit({ name: 'api.read', windowMs: 60_000, max: 300 })
export const writeLimiter = rateLimit({ name: 'api.write', windowMs: 60_000, max: 60 })
