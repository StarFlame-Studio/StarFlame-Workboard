/**
 * 阿里云验证码 2.0（图像复原滑块）· 前端 SDK 装载
 *
 * · 全局配置 window.AliyunCaptchaConfig 由 login.html 的 <head> 最前面注入
 * · SDK 脚本只插入一次，重复调用复用同一个 Promise
 * · CDN 失败时回退到同源 /aliyun-captcha.js（构建时随 public 一起发布）
 */

export const CAPTCHA_SCRIPT_ID = 'aliyun-captcha-script'
/** 阿里云验证码 2.0 场景配置（与 login.html 的 AliyunCaptchaConfig.prefix 保持一致） */
export const CAPTCHA_SCENE_ID = '1ob25exa'
export const CAPTCHA_PREFIX = 'cyqr2o'

export const CAPTCHA_CDN_SRC = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js'
export const CAPTCHA_LOCAL_SRC = '/aliyun-captcha.js'

export interface CaptchaInstance {
  /** 部分版本暴露，用于重新拉取滑块图片 */
  reInitCaptcha?: () => void
  refresh?: () => void
  /** 常见版本并不实现，调用前需判空 */
  destroy?: () => void
  [key: string]: unknown
}

export interface CaptchaVerifyResult {
  captchaResult: boolean
  bizResult?: boolean
}

export interface InitAliyunCaptchaOptions {
  SceneId: string
  prefix?: string
  mode?: 'popup' | 'embed'
  element: string
  button?: string
  captchaVerifyCallback: (captchaVerifyParam: string) => Promise<CaptchaVerifyResult>
  getInstance: (instance: CaptchaInstance) => void
  onError?: (err: unknown) => void
  language?: string
  region?: string
  immediate?: boolean
  slideStyle?: { width?: number; height?: number }
  [key: string]: unknown
}

declare global {
  interface Window {
    AliyunCaptchaConfig?: { region?: string; prefix?: string }
    initAliyunCaptcha?: (options: InitAliyunCaptchaOptions) => Promise<void>
  }
}

let loaderPromise: Promise<void> | null = null

function insertScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.id = CAPTCHA_SCRIPT_ID
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      script.remove()
      reject(new Error(`验证码脚本加载失败: ${src}`))
    }
    document.head.appendChild(script)
  })
}

/** 装载 SDK；同一页面只真正插入一次脚本 */
export function loadCaptchaScript(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.initAliyunCaptcha === 'function') {
    return Promise.resolve()
  }
  if (loaderPromise) return loaderPromise

  loaderPromise = insertScript(CAPTCHA_CDN_SRC)
    .catch(() => insertScript(CAPTCHA_LOCAL_SRC))
    .then(() => {
      if (typeof window.initAliyunCaptcha !== 'function') {
        throw new Error('验证码 SDK 未就绪')
      }
    })
    .catch((err) => {
      loaderPromise = null
      throw err
    })

  return loaderPromise
}

/** 重置滑块：SDK 只在 bizResult===false 时自己重拉图，这里作为兜底主动重拉 */
export function resetCaptcha(instance: CaptchaInstance | null): boolean {
  if (!instance) return false
  try {
    if (typeof instance.reInitCaptcha === 'function') {
      instance.reInitCaptcha()
      return true
    }
    if (typeof instance.refresh === 'function') {
      instance.refresh()
      return true
    }
  } catch (err) {
    console.warn('[captcha] reset failed', err)
  }
  return false
}

/** 回收滑块实例；SDK 多数版本没有 destroy，安全起见判空调用 */
export function destroyCaptcha(instance: CaptchaInstance | null): void {
  if (!instance) return
  try {
    if (typeof instance.destroy === 'function') instance.destroy()
  } catch (err) {
    console.warn('[captcha] destroy failed', err)
  }
}
