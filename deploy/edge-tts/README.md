# 本地 Edge-TTS 语音合成接入

星焰作业板 API 服务内置的语音合成能力：服务端在本机调用 [edge-tts](https://github.com/rany2/edge-tts)（Python 包，走微软 Edge 在线语音，免费、无需 API Key）把文本合成为 mp3，对外提供统一 HTTP 接口，供网页端 / 桌面端后续的「通知语音播报」「作业朗读」等功能复用。

> 当前状态：接口已实现并在本机验证通过（合成 / 缓存 / 音色列举 / 参数校验）。
> 未打包、未部署到生产；正式上线按「打包更新」流程另行执行。

## 一、本机运行环境

已在本机建了一个独立 venv，避免污染系统 Python：

```bash
# 目录：/opt/starflame-edge-tts/venv
python3 -m venv /opt/starflame-edge-tts/venv
/opt/starflame-edge-tts/venv/bin/pip install --no-cache-dir \
  -i https://mirrors.aliyun.com/pypi/simple edge-tts

# 自检
/opt/starflame-edge-tts/venv/bin/edge-tts --version
/opt/starflame-edge-tts/venv/bin/edge-tts --list-voices | grep zh-CN
```

- Python 3.12.3，edge-tts 体积约 31MB。
- 需要出网访问微软语音服务（`speech.platform.bing.com` 等）。本机实测可用，合成一句中文约 1~2 秒。
- 换机器部署时把 venv 放到任意稳定路径，用环境变量 `TTS_EDGE_BIN` 指向 `edge-tts` 可执行文件即可。

## 二、HTTP 接口

统一前缀 `/api/tts`（`API_PREFIX` + `/tts`，见 `apps/server/src/routes/tts.ts`）。

### 1. 合成并返回音频

```
GET /api/tts?text=同学们好，今天的作业已发布&voice=zh-CN-YunxiNeural&rate=0&volume=0&pitch=0
```

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `text` | 是 | 朗读文本，最长 1000 字（`TTS_MAX_TEXT` 可调） |
| `voice` | 否 | 音色，默认 `zh-CN-YunxiNeural`（见下方音色列表） |
| `rate` | 否 | 语速百分比，-50 ~ +100，默认 0 |
| `volume` | 否 | 音量百分比，-100 ~ +100，默认 0 |
| `pitch` | 否 | 音调 Hz，-100 ~ +100，默认 0 |

- 返回 `Content-Type: audio/mpeg`（mp3），可直接 `<audio>` / `new Audio(url).play()` 播放。
- 响应头 `X-TTS-Cache: hit|miss` 标识是否命中磁盘缓存；`Cache-Control: public, max-age=604800`。
- 未传 text 或超长返回 400；合成失败（上游不可达等）返回 502；超时返回 504。
- 单独限流：同一来源每分钟最多 30 次。

### 2. 音色列表

```
GET /api/tts/voices
```

返回 `{ default, voices: [{ name, gender, locale, styles, personality }] }`，带 1 天内存缓存。
当前共 318 个音色，其中中文 14 个，例如：

| 音色 | 性别 | 风格 |
| --- | --- | --- |
| `zh-CN-XiaoxiaoNeural` | 女 | News / Novel（温暖） |
| `zh-CN-XiaoyiNeural` | 女 | Cartoon / Novel（活泼） |
| `zh-CN-YunjianNeural` | 男 | Sports（激情） |
| `zh-CN-YunxiNeural` | 男 | Novel（活泼阳光，默认） |
| `zh-CN-YunyangNeural` | 男 | News（专业可靠） |
| `zh-CN-YunxiaNeural` | 男 | Cartoon（可爱） |
| `zh-CN-liaoning-XiaobeiNeural` | 女 | 东北方言 |
| `zh-CN-shaanxi-XiaoniNeural` | 女 | 陕西方言 |

（另有 zh-HK / zh-TW 各 3 个）

### 3. 诊断

```
GET /api/tts/status
```

返回 `{ available, bin, defaultVoice, maxText, maxConcurrency }`，用于确认本机 edge-tts 就绪，不触发合成。

## 三、实现要点（`apps/server/src/services/tts.ts`）

- **磁盘缓存**：按「音色+语速+音量+音调+文本」哈希落盘 `*.mp3`，重复请求零耗时命中（默认存 `系统临时目录/starflame-tts-cache`，可用 `TTS_CACHE_DIR` 指定）。总量超过 200MB 时按最久未访问（atime）自动清理。
- **并发限制**：信号量控制同时运行的 edge-tts 进程数（默认 3），避免并发把 CPU/网络打满。
- **原子写入**：先写 `.tmp` 再 `rename`，并发请求同一句话不会读到半截文件。
- **安全**：参数以数组形式交给 `spawn`（不经 shell），音色名做白名单校验（`[A-Za-z0-9-]`）；命令行一律用 `--key=value` 形式，规避 argparse 把 `-10%` 这类负值误判为选项。
- **超时**：默认 30s，超时 `SIGKILL` 子进程并返回 504。

## 四、环境变量（均可选，见 `apps/server/.env.example`）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `TTS_EDGE_BIN` | `/opt/starflame-edge-tts/venv/bin/edge-tts` | edge-tts 可执行文件路径 |
| `TTS_CACHE_DIR` | `<tmp>/starflame-tts-cache` | 缓存目录 |
| `TTS_MAX_TEXT` | `1000` | 单次文本上限（字） |
| `TTS_TIMEOUT_MS` | `30000` | 单次合成超时 |
| `TTS_MAX_CONCURRENCY` | `3` | 最大并发合成数 |
| `TTS_CACHE_MAX_BYTES` | `209715200` | 缓存总量上限 |
| `TTS_DEFAULT_VOICE` | `zh-CN-YunxiNeural` | 默认音色 |

## 五、本机验证记录

```
/api/tts/status            → available:true
/api/tts?text=...           → 200 audio/mpeg，X-TTS-Cache: miss（首次）/ hit（再次）
/api/tts?...rate=-15&volume=-10&pitch=-20 → 200，负值参数正常
/api/tts（空文本）          → 400 "朗读文本不能为空"
/api/tts/voices            → 318 个音色，中文 14 个
```

## 六、上线时的注意

1. 生产 API 运行的是 **另一份副本** `apps/server/dist`（不是本仓库工作区）。发布时需先 `pnpm --filter @starflame/shared build`、再 `pnpm --filter @starflame/server build`，并把 `dist` 同步过去；本机 `/opt/starflame-edge-tts/venv` 在服务器上复用即可。
2. 该接口走在现有 `/api` 反代下，nginx 无需新增配置。音频文件通常几十 KB、生成 ~2 秒，远低于 Cloudflare 100 秒上限；`api.yanhuoyiyou.cn` 保持灰云（直连）。
3. 大屏/浏览器首次播放音频仍需一次用户手势解锁（与现有通知铃声一致）。
