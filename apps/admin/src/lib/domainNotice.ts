/**
 * 域名更换公告的显示判定（后台版）。
 *
 * 与网页端 `apps/web/src/lib/domainNotice.ts` 规则一致：版本号达到常量里的
 * `DOMAIN_NOTICE_MIN_CODE` 后，本机第一次打开才弹；已读标记只写 localStorage。
 * 后台是独立构建，不共享那个文件，逻辑很短就复写一份。
 */
import { DOMAIN_NOTICE_MIN_CODE, DOMAIN_NOTICE_SEEN_KEY } from '@starflame/shared'

export function shouldShowDomainNotice(versionCode: number, seen: unknown): boolean {
  if (!Number.isFinite(versionCode)) return false
  if (versionCode < DOMAIN_NOTICE_MIN_CODE) return false
  const seenCode = Number(seen)
  if (!Number.isFinite(seenCode)) return true
  return seenCode < DOMAIN_NOTICE_MIN_CODE
}

export function readDomainNoticeSeen(): number {
  try {
    return Number(localStorage.getItem(DOMAIN_NOTICE_SEEN_KEY) || 0) || 0
  } catch {
    return 0
  }
}

export function markDomainNoticeSeen(versionCode: number): void {
  try {
    localStorage.setItem(DOMAIN_NOTICE_SEEN_KEY, String(versionCode))
  } catch {
    // 隐私模式：这次关掉就够了
  }
}
