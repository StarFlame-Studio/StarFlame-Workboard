import { Router } from 'express'
import type { Request, Response, NextFunction } from 'express'
import { ok } from '../lib/http.js'
import { readLimiter, rateLimit } from '../middleware/rateLimit.js'
import { listVoices, synthesize, edgeBinExists, edgeBinPath, ttsDefaults } from '../services/tts.js'

const router = Router()

/** 合成比普通读接口重，单独限流：同一来源每分钟最多 30 次 */
const ttsLimiter = rateLimit({ name: 'api.tts', windowMs: 60_000, max: 30 })

function num(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

/**
 * 文本转语音：GET /api/tts?text=...&voice=zh-CN-YunxiNeural&rate=0&volume=0&pitch=0
 * 直接返回 audio/mpeg（mp3）。相同参数的请求命中磁盘缓存，响应头 X-TTS-Cache: hit。
 */
router.get('/', ttsLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawText = typeof req.query.text === 'string' ? req.query.text : ''
    const result = await synthesize({
      text: rawText,
      voice: typeof req.query.voice === 'string' ? req.query.voice : undefined,
      rate: num(req.query.rate),
      volume: num(req.query.volume),
      pitch: num(req.query.pitch),
    })
    res.setHeader('Content-Type', 'audio/mpeg')
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable')
    res.setHeader('X-TTS-Cache', result.cached ? 'hit' : 'miss')
    res.sendFile(result.filePath, (err) => {
      if (err && !res.headersSent) next(err)
    })
  } catch (err) {
    next(err)
  }
})

/**
 * 可用音色列表：GET /api/tts/voices
 * 返回 name / gender / locale / styles / personality 数组。
 */
router.get('/voices', readLimiter, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const list = await listVoices()
    ok(res, { default: ttsDefaults.voice, voices: list })
  } catch (err) {
    next(err)
  }
})

/** 诊断：本机 edge-tts 是否就绪（不触发合成） */
router.get('/status', readLimiter, (_req: Request, res: Response) => {
  ok(res, {
    available: edgeBinExists(),
    bin: edgeBinPath(),
    defaultVoice: ttsDefaults.voice,
    maxText: ttsDefaults.maxText,
    maxConcurrency: ttsDefaults.maxConcurrency,
  })
})

export default router
