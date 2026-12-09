import { Router } from 'express'
import { ERROR_CODE } from '@starflame/shared'
import { ok } from '../lib/http.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { getNowWeather } from '../services/weather.js'

const router = Router()

/** 和风天气默认城市：北京 */
const DEFAULT_LOCATION = '101010100'
/** 同一 IP 每分钟最多 10 次，防止有人拿这个代理刷额度 */
const weatherLimiter = rateLimit({ name: 'weather.now', windowMs: 60_000, max: 10 })

router.get('/now', weatherLimiter, async (req, res) => {
  const raw = typeof req.query.location === 'string' ? req.query.location.trim() : ''
  const location = raw || DEFAULT_LOCATION
  if (!/^\d{5,10}$/.test(location)) {
    res.status(400).json({ code: ERROR_CODE.BAD_REQUEST, message: 'location 需为和风天气城市 ID（数字）', data: null })
    return
  }

  try {
    const result = await getNowWeather(location)
    // 便于验收「第二次是否真的走缓存」；同时告诉浏览器 5 分钟内可复用
    res.setHeader('X-Cache', result.stale ? 'STALE' : result.cached ? 'HIT' : 'MISS')
    res.setHeader('Cache-Control', 'public, max-age=300')
    ok(res, result.data)
  } catch {
    res.status(502).json({ code: 50200, message: '天气获取失败，请稍后再试', data: null })
  }
})

export default router
