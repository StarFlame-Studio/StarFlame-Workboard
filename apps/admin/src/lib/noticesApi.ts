import { deleteData, getData, patchData, postData } from './api'

/** 后台通知记录（跨班级） */
export interface AdminNotice {
  id: string
  classId: string
  className: string | null
  title: string
  content: string
  level: 'info' | 'urgent'
  pinned: boolean
  /** 发布时是否弹窗提醒（与 pinned 至少开启一项） */
  popup: boolean
  /** 是否在桌面端（一体机）全屏展示 */
  fullscreen: boolean
  /** 是否让一体机自动朗读该通知内容 */
  speak: boolean
  /** 发送状态：scheduled=定时待发送，sent=已发送 */
  status: 'scheduled' | 'sent'
  publishAt: string
  expireAt: string | null
  createdAt: string
  /** 一体机提交的文字回复数 */
  replyCount?: number
}

/** 后台查看通知回复 */
export interface AdminNoticeReply {
  id: string
  deviceId: string | null
  deviceName: string | null
  authorName: string | null
  content: string
  createdAt: string
}

export interface AdminNoticeReplyResult {
  notice: { id: string; title: string; className: string | null }
  items: AdminNoticeReply[]
  total: number
}

export interface NoticeListResult {
  items: AdminNotice[]
  total: number
  page: number
  pageSize: number
}

/** 后台通知表单：与普通通知的设置项保持一致 */
export interface AdminNoticeInput {
  title: string
  content: string
  level: 'info' | 'urgent'
  pinned: boolean
  popup: boolean
  /** 是否在桌面端（一体机）全屏展示通知 */
  fullscreen?: boolean
  /** 是否让一体机自动朗读该通知内容 */
  speak?: boolean
  /** 定时发送时间（ISO 字符串）：留空立即发送 */
  publishAt?: string | null
  expireAt?: string | null
}

export function listAdminNotices(params: { page?: number; pageSize?: number; keyword?: string; classId?: string }) {
  return getData<NoticeListResult>('/admin/notices', params)
}

/** 某条通知的一体机文字回复 */
export function getAdminNoticeReplies(id: string) {
  return getData<AdminNoticeReplyResult>('/admin/notices/' + id + '/replies')
}

export function deleteAdminNotice(id: string) {
  return deleteData('/admin/notices/' + id)
}

/** 修改已发送/定时通知的内容（改完会实时广播给对应班级的大屏） */
export function updateAdminNotice(id: string, input: AdminNoticeInput) {
  return patchData<{ id: string; updated: boolean }>('/admin/notices/' + id, input)
}

/** 批量删除已发送的通知（一次最多 200 条） */
export function deleteAdminNotices(ids: string[]) {
  return postData<{ deleted: number; ids: string[]; missing: number }>('/admin/notices/delete-batch', { ids })
}

/** 群发：同一份内容发到多个班级 */
export function broadcastNotice(classIds: string[], input: AdminNoticeInput) {
  return postData<{ created: number; classIds: string[] }>('/admin/notices/broadcast', { classIds, ...input })
}

/** 批量：每个班级一条独立内容 */
export function batchSendNotices(items: Array<AdminNoticeInput & { classId: string }>) {
  return postData<{ created: number }>('/admin/notices/batch', { items })
}
