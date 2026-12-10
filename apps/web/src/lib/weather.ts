/** 和风天气实况字段（与后端 /weather/now 的 data 对齐） */
export interface WeatherNow {
  temp: string
  text: string
  icon: string
  windDir: string
  humidity: string
  windScale: string
  windSpeed: string
  feelsLike: string
  obsTime: string
  pressure: string
}

/** 多日预报里的单天（与后端 /weather/forecast 的 data 对齐） */
export interface WeatherDaily {
  date: string
  tempMax: string
  tempMin: string
  textDay: string
  iconDay: string
  windDirDay: string
  windScaleDay: string
  windSpeedDay: string
  humidity: string
  uvIndex: string
  sunrise: string
  sunset: string
  precip: string
}

/** 逐小时预报（与后端 /weather/hourly 的 data 对齐） */
export interface WeatherHourly {
  time: string
  temp: string
  text: string
  icon: string
  windDir: string
  windSpeed: string
}

/** 实时空气质量（与后端 /weather/air 的 data 对齐） */
export interface WeatherAir {
  aqi: string
  category: string
  pm2p5: string
  pubTime: string
}

/** 空气质量等级 → 颜色（优绿、良黄、污染逐级转红） */
export function aqiColor(category: string | undefined): string {
  if (!category) return 'surface-variant'
  if (category.includes('优')) return 'success'
  if (category.includes('良')) return 'warning'
  if (category.includes('轻度')) return 'orange'
  if (category.includes('中度')) return 'deep-orange'
  if (category.includes('重度') || category.includes('严重')) return 'error'
  return 'surface-variant'
}

interface WeatherLook {
  icon: string
  label: string
}

/**
 * 和风图标代码 → MDI 图标。
 * 和风代码是分段数字（100 晴、101-103 多云、3xx 雨、4xx 雪、5xx 雾霾…），
 * 这里按段归类，前端只依赖本地字体，不请求和风图标 CDN。
 */
export function weatherLook(code: string, night = false): WeatherLook {
  const n = Number(code)
  if (n === 100 || n === 150) return night ? { icon: 'mdi-weather-night', label: '晴' } : { icon: 'mdi-weather-sunny', label: '晴' }
  if ((n >= 101 && n <= 103) || n === 151 || n === 152) {
    return night ? { icon: 'mdi-weather-night-partly-cloudy', label: '多云' } : { icon: 'mdi-weather-partly-cloudy', label: '多云' }
  }
  if (n === 104 || n === 153 || n === 154) return { icon: 'mdi-weather-cloudy', label: '阴' }
  if (n === 302 || n === 303) return { icon: 'mdi-weather-lightning-rainy', label: '雷阵雨' }
  if (n >= 300 && n <= 399) {
    return n === 301 || n === 304 || n === 308 || n === 310 || n === 311 || n === 312 || n === 316 || n === 317 || n === 318 || n === 350 || n === 351
      ? { icon: 'mdi-weather-pouring', label: '暴雨' }
      : { icon: 'mdi-weather-rainy', label: '雨' }
  }
  if (n >= 400 && n <= 499) return { icon: 'mdi-weather-snowy', label: '雪' }
  if (n === 500 || n === 501 || n === 509 || n === 510 || n === 514 || n === 515) {
    return { icon: 'mdi-weather-fog', label: '雾' }
  }
  if (n >= 502 && n <= 508) return { icon: 'mdi-weather-hazy', label: '霾' }
  if (n >= 600 && n <= 699) return { icon: 'mdi-weather-windy', label: '沙尘' }
  if (n === 900) return { icon: 'mdi-thermometer-high', label: '热' }
  if (n === 901) return { icon: 'mdi-thermometer-low', label: '冷' }
  return { icon: 'mdi-weather-cloudy', label: '天气' }
}
