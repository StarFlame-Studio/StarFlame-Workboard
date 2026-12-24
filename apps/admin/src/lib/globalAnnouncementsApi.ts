import { deleteData, getData, patchData, postData } from './api'
import type { GlobalAnnouncementAudience } from '@starflame/shared'

export type GlobalAnnouncementType = 'announcement' | 'notification'

export interface AdminGlobalAnnouncement {
  id: string
  title: string
  content: string
  type: GlobalAnnouncementType
  publishAt: string
  expireAt: string | null
  audience: GlobalAnnouncementAudience
  createdAt: string
  updatedAt: string
  status: 'scheduled' | 'active' | 'expired'
}

export interface GlobalAnnouncementInput {
  title?: string
  content: string
  type: GlobalAnnouncementType
  publishAt?: string | null
  expireAt?: string | null
  audience?: GlobalAnnouncementAudience
}

export function listGlobalAnnouncements() {
  return getData<{ items: AdminGlobalAnnouncement[] }>('/admin/global-announcements')
}

export function createGlobalAnnouncement(input: GlobalAnnouncementInput) {
  return postData<{ item: AdminGlobalAnnouncement | null }>('/admin/global-announcements', input)
}

export function updateGlobalAnnouncement(id: string, input: Partial<GlobalAnnouncementInput>) {
  return patchData<{ item: AdminGlobalAnnouncement | null }>('/admin/global-announcements/' + id, input)
}

export function deleteGlobalAnnouncement(id: string) {
  return deleteData<{ id: string; deleted: boolean }>('/admin/global-announcements/' + id)
}
