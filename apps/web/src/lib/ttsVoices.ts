// 通知朗读可选音色（Edge-TTS）。默认晓晓女声，与 packages/shared 的 DEFAULT_TTS_VOICE 一致。
export interface TtsVoiceOption {
  /** Edge-TTS 音色名，传给 /api/tts 的 voice 参数 */
  value: string
  title: string
  desc: string
}

export const TTS_VOICE_OPTIONS: TtsVoiceOption[] = [
  { value: 'zh-CN-XiaoxiaoNeural', title: '晓晓', desc: '女声 · 温暖亲切（默认）' },
  { value: 'zh-CN-XiaoyiNeural', title: '晓伊', desc: '女声 · 活泼' },
  { value: 'zh-CN-YunxiNeural', title: '云希', desc: '男声 · 阳光活泼' },
  { value: 'zh-CN-YunjianNeural', title: '云健', desc: '男声 · 激情解说' },
  { value: 'zh-CN-YunyangNeural', title: '云扬', desc: '男声 · 专业播音' },
  { value: 'zh-CN-YunxiaNeural', title: '云夏', desc: '男声 · 可爱童声' },
  { value: 'zh-CN-liaoning-XiaobeiNeural', title: '晓北', desc: '女声 · 东北话' },
  { value: 'zh-CN-shaanxi-XiaoniNeural', title: '晓妮', desc: '女声 · 陕西话' },
  { value: 'zh-HK-HiuMaanNeural', title: '曉曼', desc: '女声 · 粤语' },
  { value: 'zh-HK-WanLungNeural', title: '雲龍', desc: '男声 · 粤语' },
  { value: 'zh-TW-HsiaoChenNeural', title: '曉臻', desc: '女声 · 台湾国语' },
  { value: 'zh-TW-YunJheNeural', title: '雲哲', desc: '男声 · 台湾国语' },
]

export const DEFAULT_SPEAK_VOICE = 'zh-CN-XiaoxiaoNeural'
