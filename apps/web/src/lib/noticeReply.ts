import type { NoticeReplyItem } from '@starflame/shared'
import { getData, postData } from './api'

export interface NoticeReplySendResult {
  reply: NoticeReplyItem
  replyCount: number
}

export interface NoticeReplyListResult {
  items: NoticeReplyItem[]
  total: number
}

/** 一体机用文字回复老师的通知 */
export function sendNoticeReply(noticeId: string, input: { content: string; authorName?: string }) {
  return postData<NoticeReplySendResult>('/board/notices/' + noticeId + '/reply', input)
}

/** 拉取某条通知的全部回复（刷新后仍能看到） */
export function fetchNoticeReplies(noticeId: string) {
  return getData<NoticeReplyListResult>('/board/notices/' + noticeId + '/replies')
}

/** 回复时间：今天只显示时分，其余显示月日时分 */
export function formatReplyTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  const clock = pad(date.getHours()) + ':' + pad(date.getMinutes())
  return sameDay ? clock : pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + ' ' + clock
}
