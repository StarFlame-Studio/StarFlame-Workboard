import { deleteData, getData, patchData, postData } from './api'

/** 在线随机壁纸图源（后台可增删改与启用/停用） */
export interface AdminWallpaperSource {
  id: string
  name: string
  description: string
  url: string
  enabled: boolean
  sort: number
}

export interface WallpaperSourceListResult {
  items: AdminWallpaperSource[]
}

export interface WallpaperSourceInput {
  name: string
  description?: string
  url: string
  enabled?: boolean
  sort?: number
}

export function listWallpaperSources(): Promise<WallpaperSourceListResult> {
  return getData<WallpaperSourceListResult>('/admin/wallpaper-sources')
}

export function createWallpaperSource(input: WallpaperSourceInput): Promise<WallpaperSourceListResult> {
  return postData<WallpaperSourceListResult>('/admin/wallpaper-sources', input)
}

export function updateWallpaperSource(id: string, input: Partial<WallpaperSourceInput>): Promise<WallpaperSourceListResult> {
  return patchData<WallpaperSourceListResult>('/admin/wallpaper-sources/' + id, input)
}

export function deleteWallpaperSource(id: string): Promise<WallpaperSourceListResult> {
  return deleteData<WallpaperSourceListResult>('/admin/wallpaper-sources/' + id)
}
