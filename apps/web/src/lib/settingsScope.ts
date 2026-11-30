import { computed } from 'vue'
import { useSessionStore } from '@/stores/session'

/**
 * 云端设置同步范围。
 *
 * 是否参与班级设置的云端同步，只由「绑定授权码的类型」决定：
 * - 一体机授权码（role === 'terminal'）：设置写进云端，同一班级的所有大屏同步生效；
 * - 其他授权码（老师 / 学生 / 家长 / 游客）：只读取云端设置作底稿，之后的改动仅保存在本机。
 *
 * 不再参考屏幕尺寸或自动识别的设备模式：同一台机器换浏览器缩放、外接投影，
 * 或手动指定「设备模式」，都不会改变它的同步身份。
 * 服务端同样只按设备 role 判定（见 apps/server/src/routes/board.ts 的 PATCH /settings）。
 */
const terminalRole = computed(() => {
  try {
    return useSessionStore().role === 'terminal'
  } catch {
    // Pinia 还没装好（极早期调用）：按非一体机处理，避免误写云端
    return false
  }
})

/** 当前设备是否参与班级设置的云端同步（响应式）：只看授权码类型 */
export const settingsCloudSyncEnabled = computed(() => terminalRole.value)

/** 当前设备是否参与班级设置的云端同步（普通函数里用） */
export function canSyncSettingsToCloud(): boolean {
  return settingsCloudSyncEnabled.value
}

export { isSmallDeviceMode } from '@/lib/deviceMode'
