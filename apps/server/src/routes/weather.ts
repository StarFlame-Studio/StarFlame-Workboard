import { Router } from 'express'
import { ERROR_CODE } from '@starflame/shared'
import { ok } from '../lib/http.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { getNowWeather } from '../services/weather.js'
import { lookupCityByCoords, searchCities } from '../services/weatherGeo.js'

const router = Router()

/** 和风天气默认城市：北京 */
const DEFAULT_LOCATION = '101010100'
/** 同一 IP 每分钟最多 10 次，防止有人拿这个代理刷额度 */
const weatherLimiter = rateLimit({ name: 'weather.now', windowMs: 60_000, max: 10 })
/** 定位反查与城市搜索都是低频操作，但同样是按次计费，单独限流 */
const lookupLimiter = rateLimit({ name: 'weather.lookup', windowMs: 60_000, max: 15 })
const searchLimiter = rateLimit({ name: 'weather.search', windowMs: 60_000, max: 20 })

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

/**
 * 经纬度 → 城市（和风 GeoAPI 代理）。
 * 浏览器定位只给经纬度，这里换回和风城市 ID（如 101280109），后续天气请求都用它。
 */
router.get('/lookup-by-coords', lookupLimiter, async (req, res) => {
  const lon = Number(typeof req.query.lon === 'string' ? req.query.lon : NaN)
  const lat = Number(typeof req.query.lat === 'string' ? req.query.lat : NaN)
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
    res.status(400).json({ code: ERROR_CODE.BAD_REQUEST, message: 'lon/lat 需为合法经纬度', data: null })
    return
  }

  try {
    const city = await lookupCityByCoords(lon, lat)
    if (!city) {
      res.status(404).json({ code: 40400, message: '该坐标没有匹配的城市', data: null })
      return
    }
    res.setHeader('Cache-Control', 'private, max-age=86400')
    ok(res, city)
  } catch {
    res.status(502).json({ code: 50200, message: '定位解析失败，请稍后再试', data: null })
  }
})

/** 城市名搜索（「天河」→ 广东省 广州市 天河区），供设置页选择地区 */
router.get('/search-city', searchLimiter, async (req, res) => {
  const keyword = (typeof req.query.keyword === 'string' ? req.query.keyword : '').trim()
  if (!keyword || keyword.length > 40) {
    res.status(400).json({ code: ERROR_CODE.BAD_REQUEST, message: 'keyword 长度需在 1–40 之间', data: null })
    return
  }

  try {
    const list = await searchCities(keyword)
    res.setHeader('Cache-Control', 'public, max-age=600')
    ok(res, list)
  } catch {
    res.status(502).json({ code: 50200, message: '城市搜索失败，请稍后再试', data: null })
  }
})

export default router
