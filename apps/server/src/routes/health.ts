import { Router } from 'express'
import { pingDatabase } from '../db/index.js'

const router = Router()

/** 健康检查探针结果缓存 500ms 并合并并发探测：高频探活不再把 SELECT 1 打到 RDS */
const PING_CACHE_TTL_MS = 500
let cachedOk: boolean | null = null
let cachedAt = 0
let inflight: Promise<boolean> | null = null

function dbHealthy(): Promise<boolean> {
  const now = Date.now()
  if (cachedOk !== null && now - cachedAt < PING_CACHE_TTL_MS) return Promise.resolve(cachedOk)
  if (!inflight) {
    inflight = pingDatabase()
      .then((ok) => {
        cachedOk = ok
        cachedAt = Date.now()
        inflight = null
        return ok
      })
      .catch(() => {
        cachedOk = false
        cachedAt = Date.now()
        inflight = null
        return false
      })
  }
  return inflight
}

router.get('/', async (_req, res) => {
  const dbOk = await dbHealthy()
  res.status(dbOk ? 200 : 503).json({
    code: 0,
    message: dbOk ? 'ok' : 'database unavailable',
    data: {
      status: dbOk ? 'ok' : 'degraded',
      uptime: Math.round(process.uptime()),
      db: dbOk,
      time: new Date().toISOString(),
    },
  })
})

export default router
