import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { getDataExternal } from './api'
import {
  DEFAULT_WEATHER_LOCATION,
  WEATHER_LOCATION_EVENT,
  clearWeatherLocation,
  readWeatherLocation,
  writeWeatherLocation,
  type WeatherLocation,
} from './weatherLocation'

/** 地区来源：手动保存 / 浏览器定位 / 兜底默认 */
export type WeatherLocationSource = 'saved' | 'geo' | 'default'

const LOCATION_TIMEOUT_MS = 10_000

interface UseWeatherLocation {
  /** 当前使用的地区（默认北京） */
  location: Ref<WeatherLocation>
  /** 当前地区的来源 */
  source: Ref<WeatherLocationSource>
  /** 定位中 */
  locating: Ref<boolean>
  /** 权限被拒绝（可在设置页提示用户去浏览器设置里恢复） */
  denied: Ref<boolean>
  /** 定位失败 / 使用默认地区时的提示文案；成功时为 '' */
  hint: ComputedRef<string>
  /** 按优先级解析地区：本地保存 → 浏览器定位 → 默认 */
  resolve: () => Promise<WeatherLocation>
  /** 保存用户选择的地区，并通知看板刷新 */
  setLocation: (next: WeatherLocation) => void
  /** 清除保存的地址并重新自动定位（设置页「恢复自动定位」） */
  resetToAuto: () => Promise<WeatherLocation>
}

/**
 * 天气地区的唯一数据源：
 * ① localStorage 里有合法配置就直接用（手动选择优先，不再打扰定位）；
 * ② 没有则用浏览器定位换经纬度，再由后端 /weather/lookup-by-coords 换回和风城市 ID；
 * ③ 定位被拒绝 / 超时 / 页面不是 HTTPS 时，回退默认城市并给出可读提示。
 */
export function useWeatherLocation(): UseWeatherLocation {
  const location = ref<WeatherLocation>(DEFAULT_WEATHER_LOCATION)
  const source = ref<WeatherLocationSource>('default')
  const locating = ref(false)
  const denied = ref(false)
  const hintText = ref('')

  const hint = computed(() => hintText.value)

  function fallback(message: string): WeatherLocation {
    location.value = DEFAULT_WEATHER_LOCATION
    source.value = 'default'
    hintText.value = message
    return DEFAULT_WEATHER_LOCATION
  }

  async function locate(): Promise<WeatherLocation> {
    locating.value = true
    hintText.value = ''
    try {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        return fallback('当前设备不支持定位，已为您展示默认地区。')
      }
      // 浏览器只在安全上下文（HTTPS 或 localhost）里允许定位
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        return fallback('当前页面不是 HTTPS，浏览器不允许定位，已为您展示默认地区。')
      }

      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: LOCATION_TIMEOUT_MS,
          maximumAge: 5 * 60 * 1000,
        })
      })

      const found = await getDataExternal<WeatherLocation>('/weather/lookup-by-coords', {
        lon: Number(position.coords.longitude.toFixed(4)),
        lat: Number(position.coords.latitude.toFixed(4)),
      })
      if (!found || !/^\d{5,10}$/.test(found.id)) {
        return fallback('未能获取定位，已为您展示默认地区。')
      }

      writeWeatherLocation(found)
      location.value = found
      source.value = 'geo'
      denied.value = false
      hintText.value = ''
      return found
    } catch (error) {
      // GeolocationPositionError.code === 1 表示用户拒绝授权
      const code = (error as { code?: number })?.code
      denied.value = code === 1
      if (code === 1) return fallback('定位权限被拒绝，已为您展示默认地区。可在浏览器地址栏允许定位，或手动选择地区。')
      if (code === 3) return fallback('定位超时，已为您展示默认地区。可手动选择地区。')
      return fallback('未能获取定位，已为您展示默认地区。')
    } finally {
      locating.value = false
    }
  }

  async function resolve(): Promise<WeatherLocation> {
    const saved = readWeatherLocation()
    if (saved) {
      location.value = saved
      source.value = 'saved'
      denied.value = false
      hintText.value = ''
      return saved
    }
    return locate()
  }

  function setLocation(next: WeatherLocation): void {
    writeWeatherLocation(next)
    location.value = next
    source.value = 'saved'
    denied.value = false
    hintText.value = ''
    try {
      window.dispatchEvent(new Event(WEATHER_LOCATION_EVENT))
    } catch {
      // 非浏览器环境（测试）忽略
    }
  }

  async function resetToAuto(): Promise<WeatherLocation> {
    clearWeatherLocation()
    source.value = 'default'
    denied.value = false
    try {
      window.dispatchEvent(new Event(WEATHER_LOCATION_EVENT))
    } catch {
      // 同上
    }
    return locate()
  }

  return { location, source, locating, denied, hint, resolve, setLocation, resetToAuto }
}
