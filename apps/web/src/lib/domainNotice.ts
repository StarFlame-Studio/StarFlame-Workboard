/**
 * 域名更换公告的显示判定。
 *
 * 规则只有两条：
 * 1. 当前构建的版本号必须达到 DOMAIN_NOTICE_MIN_CODE —— 这样公告会「跟着下一个版本发」，
 *    日常构建（版本号还没升）不会突然在用户面前弹窗；
 * 2. 本机还没看过这条公告（已读标记写在 localStorage，不进云端设置）。
 *
 * 之所以不用「和上一版比对了什么」，是因为网页端不维护版本历史：
 * 只要记住「看过 1018 及以后的公告」这一个数字就够了，之后升到 1019、1020 都不会重复弹。
 */
import { DOMAIN_NOTICE_MIN_CODE, DOMAIN_NOTICE_SEEN_KEY } from '@starflame/shared'

/** 判断当前版本与该机的已读记录是否还需要弹公告 */
export function shouldShowDomainNotice(versionCode: number, seen: unknown): boolean {
  if (!Number.isFinite(versionCode)) return false
  if (versionCode < DOMAIN_NOTICE_MIN_CODE) return false
  const seenCode = Number(seen)
  if (!Number.isFinite(seenCode)) return true
  return seenCode < DOMAIN_NOTICE_MIN_CODE
}

/** 读取本机已读标记（隐私模式下可能读不到，按「没看过」处理） */
export function readDomainNoticeSeen(): number {
  try {
    return Number(localStorage.getItem(DOMAIN_NOTICE_SEEN_KEY) || 0) || 0
  } catch {
    return 0
  }
}

/** 记下已读，下次不再弹 */
export function markDomainNoticeSeen(versionCode: number): void {
  try {
    localStorage.setItem(DOMAIN_NOTICE_SEEN_KEY, String(versionCode))
  } catch {
    // 隐私模式：这次关掉就够，下次还会弹，不影响使用
  }
}
