import { Router } from 'express'
import { quickClassCreateSchema } from '@starflame/shared'
import { writeLimiter } from '../middleware/rateLimit.js'
import { validateBody } from '../middleware/validate.js'
import { ok } from '../lib/http.js'
import { createQuickClass } from '../services/quickClass.js'

const router = Router()

/** 欢迎页「快速开始」：免登录创建云端班级（占位负责人，后台凭绑定码认领） */
router.post('/quick-class', writeLimiter, validateBody(quickClassCreateSchema), async (req, res, next) => {
  try {
    const input = req.validated as { name: string; grade?: string | null; school?: string | null }
    const result = await createQuickClass(input)
    ok(res, result, '班级已创建')
  } catch (error) {
    next(error)
  }
})

export default router
