# 星焰作业板 · StarFlame Workboard

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.5.1-orange.svg)](https://github.com/StarFlame-Studio/StarFlame-Workboard/releases)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/desktop-Windows%20%7C%20Linux-0078D4.svg)](https://zy.starflameleap.com/download/)

> **把今天交给大屏** —— 面向中小学课堂的实时作业看板系统。

星焰作业板把今日 / 本周作业、考试安排与通知公告搬进教室大屏，教室一体机、老师设备、学生设备通过「班级码 + 授权码」接入并实时同步。支持云端与本地两种部署模式，提供 Windows 桌面端（win7 / win10 / win11）与可安装的网页端 PWA，并附带管理后台。

| 入口 | 地址 |
| --- | --- |
| 网页端 | <https://zy.starflameleap.com/> |
| 管理后台 | <https://zyadmin.starflameleap.com/> |
| API | <https://zyapi.starflameleap.com/> |
| 下载页 | <https://zy.starflameleap.com/download/> |
| 开源仓库 | [GitHub](https://github.com/StarFlame-Studio/StarFlame-Workboard) ｜ [Gitee](https://gitee.com/starflame-studio/starflame-workboard) |

---

## 目录

**第一部分 · 产品介绍**

- [1. 项目简介](#1-项目简介)
- [2. 产品入口](#2-产品入口)
- [3. 功能详解](#3-功能详解)
- [4. 与 Classworks 的关系](#4-与-classworks-的关系)

**第二部分 · 开发指南**

- [5. 技术栈](#5-技术栈)
- [6. 目录结构](#6-目录结构)
- [7. 环境要求](#7-环境要求)
- [8. 快速开始](#8-快速开始)
- [9. 环境变量](#9-环境变量)
- [10. 常用命令](#10-常用命令)
- [11. 数据库与迁移](#11-数据库与迁移)
- [12. 构建](#12-构建)
- [13. 桌面端构建与发布](#13-桌面端构建与发布)
- [14. 版本号规则](#14-版本号规则)
- [15. 线上部署](#15-线上部署)
- [16. 安全与提交注意](#16-安全与提交注意)
- [17. 故障排查](#17-故障排查)
- [18. 贡献与许可证](#18-贡献与许可证)

---

# 第一部分 · 产品介绍

## 1. 项目简介

一到放学，黑板上写满作业、课代表追着问、家长群里来回确认——这些场景每个中小学老师都不陌生。星焰作业板要做的，就是让「今天要做什么」在一块屏上被所有人看清：

- **作业上大屏**：今日 / 本周作业按科目分区展示，内容分条列出；编辑时课本、页码与「明天交」「下周交」等常用操作点选即填。
- **通知要读到**：通知可以做成弹窗，学生点「我已阅读」才算完成；也可整屏展示、首页置顶或语音朗读，支持加急、定时、有效期、已读统计与回复。
- **看板懂课表**：跟着作息自动切换日期、显示放学倒计时；上课时段桌面端暂停静默更新，下课后 5 分钟自动继续。
- **多端同一画面**：教室一体机、老师设备、学生设备用「班级码 + 授权码」接入并实时同步，学生与家长只读查看。
- **装好少操心**：网页端即开即用、可装成 PWA；Windows 桌面端免管理员权限安装、静默自动更新，支持 win7 / win10 / win11；云端与本地双模式，断网也能看缓存。
- **日常小工具**：出勤统计、随机点名、时间与天气、一言、倒计时、倒数日、秒表、计时器、白板、主题与壁纸。

适用场景：班级教室一体机、班主任与任课老师设备、学生 / 家长只读查看，以及校级信息化管理（后台统一维护班级、作息、设备与授权码）。

## 2. 产品入口

网页端是多页应用（每页独立入口，nginx 重写为无后缀地址）：

| 页面 | 地址 | 说明 |
| --- | --- | --- |
| 作业看板 | `/` | 教室大屏 / 一体机主界面，作业墙或经典布局 |
| 教师首页 | `/home` | 老师设备登录后的工作台 |
| 接入设备 | `/bind` | 输入班级码、授权码绑定设备；授权码留空为游客只读 |
| 作业列表 | `/list` | 按日期 / 科目查看、编辑与发布作业 |
| 考试安排 | `/exams` | 配置考试与各科时间，导出给播放器 |
| 作业模板设置 | `/templates` | 分科目课本、页码范围与快捷操作 |
| 设置 | `/settings` | 主题、编辑、科目、花名册、作息、随机点名、天气等 |
| 欢迎引导 | `/welcome` | 首次进入的引导页 |

管理后台（默认管理员账号由种子脚本创建）提供工作台概览、班级看板（作业 / 考试 / 设置 / 作息安排 / 科目 / 花名册 / 通知 / 自定义卡片 / 考勤 / 授权码）、班级与作息管理、设备管理、通知、用户、审计日志、更新日志、反馈、功能投票、壁纸图源、星焰通行证绑定等页面。

## 3. 功能详解

### 3.1 作业看板

- **按科目分区展示**：今日 / 本周作业按科目排布，每条作业的内容按行分条列出。
- **编辑与发布**：作业有草稿与已发布两种状态；编辑弹窗支持多行分条、自动保存提示。
- **课本与页码插入**：模板中可为每个科目配置课本（如「数学 上册」+ 页码范围 `1-10,15`），编辑作业时每个页码生成一个按钮，点一下即插入；另有通用课本。
- **快捷操作**：为作业编辑弹窗配置常用按钮文本（如「明天交」「今晚交」「下周交」），减少重复输入。
- **自动日期切换**：第一节课前显示最近一个有作业的日期，第一节课开始后切回当天；当天不上课时全天显示最近有作业的日期；手动翻看其他日期时暂停自动切换。
- **看板布局**：作业墙（默认适配移动端）与经典布局（默认适配宽屏）一键切换；支持拖动 / 移动排序、单卡片字号调整、从看板移除，改乱了可「恢复默认布局」。
- **卡片组件库**：时间卡、天气、一言、倒计时、倒数日、秒表、计时器、出勤、考试、白板、自定义卡片；可添加「通知事项」「值日表」等自定义卡片。
- **白板卡片**：一体机上可直接手写，只读设备显示只读提示。
- **状态提示**：看板显示游客只读、离线缓存与待同步条数等状态。

### 3.2 通知中心

- **发布选项**：加急 / 普通、首页置顶、弹窗提醒、整屏展示、语音朗读、定时发送、有效期（可自定义到期时间）。
- **弹窗提醒**：遮罩弹出，学生必须点击「我已阅读」；与整屏展示互斥，不会相互叠加（仅为一体机设备执行）。
- **整屏展示**：适合教室大屏的整屏通知。
- **语音朗读**：一体机与 Windows 桌面端可朗读通知；桌面端朗读时按作息自动调节系统音量（上课时段 40%、非上课时段 70%），读完恢复原音量。
- **已读与回复**：按设备统计已读人数，可查看已读名单，学生可回复通知。
- **通知留存**：通知抽屉与通知页保留历史；老师、学生、家长、游客设备在首页查看置顶通知。

### 3.3 课表与作息

- **作息设置**：每周上学时间、走读放学时间、住宿放学时间，以及每天各节课的时间。
- **放学倒计时**：跟随作息时间；课铃偏移可手动校准，也可设置每天自动微调（固定步长）。
- **自动日期**：结合作息自动切换日期（见 3.1）与倒计时显示。
- **上课时段**：桌面端在作息的上课时段内暂停静默更新（不下载、不安装），下课后 5 分钟自动继续；也可以在更新弹窗里点「立即更新」；作业与通知的实时同步不受影响。
- 作息与课表设置由班级维度维护，一体机可修改并同步云端。

### 3.4 考试安排

- **考试配置**：考试名称、描述、考场、各科起止时间，一处维护。
- **导出联动**：导出 `.json` / `.ea2`，交给 ExamSchedule 或 EA2 播放器使用；也可直接打开 ExamSchedule / 拉起 EA2 播放器。
- **考试卡片**：看板展示考试卡片与考试信息；考试进行中自动收起一言卡片，把注意力留给考试。
- 本功能不涉及考场座位编排与成绩统计。

### 3.5 出勤与随机点名

- **出勤统计**：按日期记录每名学生的出勤状态；侧栏汇总应到、实到、请假、迟到；「全部出勤」一键完成。
- **随机点名**：按姓名或学号抽取，可选抽取人数，可排除缺勤 / 迟到学生，名单来自花名册。

### 3.6 看板小工具与个性化

- **时间卡**：时钟、多日天气 / 实时天气、一言；右侧内容可按顺序轮换，也可以加空组件统一轮换时间。
- **天气**：按设置的城市 / 地区显示多日预报或实时天气，服务端代理和风天气接口，前端不暴露密钥。
- **一言**：来源与分类可在设置中调整。
- **倒计时 / 倒数日 / 秒表 / 计时器**：考试、活动倒计时与课堂活动计时。
- **亮 / 暗主题**：每台设备各自生效（本机设置）。
- **卡片主题**：默认 / 磨砂玻璃 / 液态玻璃；液态玻璃可调折射强度、色散、高光等参数，支持 SVG / WebGL 渲染器。
- **壁纸**：内置壁纸可单选或多选，支持每天轮换；后台可管理壁纸图源并启用 / 停用。

### 3.7 多端设备接入与权限

- **四种角色**：一体机 / 老师设备 / 学生设备 / 家长设备；学生、家长与游客设备只读，不显示随机点名和名单入口。
- **接入方式**：网页或桌面端输入「班级码 + 授权码」绑定设备；授权码留空即为游客（需班级开启游客登录）；老师也可以发预配链接，自动填好班级码、授权码和设备名称。
- **设置归属**：班级设置存云端，由一体机统一维护、班级内多台大屏同步生效；主题、壁纸等本机设置留在各自设备。
- **设备管理**（后台）：按在线状态筛选、批量吊销、一键重置授权码（旧码立即失效）、远程卸载桌面版（在线设备几秒内静默卸载；离线设备保留 24 小时指令，下次联网执行；网页端不受影响；低于最低版本的客户端不下发）。

### 3.8 离线能力与部署模式

- **云端模式**：多台设备经服务端实时同步；服务端基于 Socket.IO，可选 Redis 支持多实例部署（不可用时自动回退进程内模式）。
- **本地模式**：不依赖服务器也能开始使用。
- **离线缓存**：断网时展示缓存数据，联网后自动同步，并提示待同步条数。
- **PWA**：网页端可安装为 PWA，Service Worker 提供离线壳；管理后台不注册 Service Worker。

### 3.9 管理后台

- **工作台概览**：查看班级、设备与今日作业的运行情况。
- **班级看板**：作业、考试、设置、作息安排、科目、花名册、通知、自定义卡片、考勤、授权码一页管理。
- **班级 / 作息 / 设备 / 通知 / 用户管理**：含设备在线状态、批量吊销、重置授权码、远程卸载桌面版。
- **审计日志、更新日志、反馈与功能投票墙、壁纸图源**。
- **星焰通行证绑定**：旧账号迁移 / 登录后可绑定星焰通行证邮箱（邮箱验证码）。

### 3.10 桌面端

- **Windows 桌面端**：Electron 应用，提供 win7 / win10 / win11 安装包与便携版；安装器可安装到所选磁盘（C 盘落在 `%LOCALAPPDATA%`），**不请求管理员权限**；选盘页会提示冰点还原环境建议装在非 C 盘。
- **自动更新**：electron-updater 通过七牛 CDN 的稳定目录检查更新（`https://zyoss.starflameleap.com/download/update/<channel>/latest.yml`），静默下载、静默安装；上课时段暂停，结束后继续。
- **引导安装器**：`StarflameWorkboard-Setup-<版本>-<构建号>.exe`，按系统自动挑选对应通道并引导安装。
- **Linux**：提供 AppImage（应用内更新）与 deb（由包管理器维护）。
- **桌面悬浮条**：从桌面端可快速回到看板。

## 4. 与 Classworks 的关系

星焰作业板基于 [Classworks](https://github.com/Moonrend/Classworks)（作者 Moonrend，AGPL-3.0）二次开发，延续了作业内容、课本页码模板等数据模型与设计思路：

| 方面 | 星焰作业板的变化 |
| --- | --- |
| 服务端 | 重构为 Express 5 + Drizzle ORM + MySQL + Socket.IO（可选 Redis） |
| 前端 | 拆分为作业看板（PWA）、管理后台、Electron 桌面端三个应用，类型与校验抽到 `packages/shared` 共享 |
| 设备接入 | 新增「班级码 + 授权码」设备模型、预配链接、只读角色、设备吊销与重置 |
| 通知 | 新增弹窗已读、整屏展示、置顶、加急、定时、有效期、语音朗读、已读统计与回复 |
| 考试 | 新增考试配置与 ExamSchedule / EA2 播放器导出联动 |
| 日常工具 | 新增出勤统计、随机点名、白板卡片、自定义卡片、壁纸图源 |
| 桌面端 | 新增 win7 / win10 / win11 三通道打包、NSIS 选盘免提权安装、引导安装器与静默自动更新 |

原项目版权归原作者所有，本项目同样以 AGPL-3.0 开源；详细许可证见 [LICENSE](LICENSE)。

---

# 第二部分 · 开发指南

## 5. 技术栈

| 层 | 技术 |
| --- | --- |
| 服务端 | Node.js ≥ 20、TypeScript、Express 5、Drizzle ORM、MySQL（mysql2）、Socket.IO、Redis（可选，多实例）、Zod、JWT（jsonwebtoken）、bcryptjs、pino、helmet、cors |
| 网页端 | Vue 3、Vuetify 3、Pinia、Vue Router、Vite 7、vite-plugin-pwa、@vitejs/plugin-legacy、axios、socket.io-client、idb |
| 管理后台 | Vue 3、Vuetify 3、Pinia、Vue Router、Vite 7（MPA，构建后有 postbuild 处理） |
| 桌面端 | Electron 33（win10 / linux）、Electron 22.3.27（win7-ia32）、electron-builder、electron-updater、esbuild |
| 通用 | pnpm workspace、TypeScript 5、共享包 `@starflame/shared`（类型、Zod 校验、常量） |
| 第三方 | 七牛云对象存储（图床上传）、和风天气、本地 edge-tts |

## 6. 目录结构

```text
星焰作业板/
├── apps/
│   ├── server/             Express API + Socket.IO（默认 :3002）
│   │   ├── src/
│   │   │   ├── db/          schema.ts、seed.ts、migrations
│   │   │   ├── routes/      auth / board / admin / device / exams / notices / weather / tts / whiteboard 等
│   │   │   ├── services/    redis、缓存、实时、TTS、桌面更新等
│   │   │   └── env.ts       环境变量读取
│   │   ├── drizzle/         迁移 SQL 文件
│   │   └── scripts/migrate.mjs
│   ├── web/                Vue 3 多页 PWA（默认 :3031）
│   │   ├── *.html          每页一个入口：index / home / bind / list / exams / templates / settings / welcome
│   │   └── src/{entries,pages,components,lib,stores,styles}
│   ├── admin/              Vue 3 管理后台（默认 :3032）
│   │   └── src/pages/      Overview / Classes / ClassBoard / Devices / Notices / Schedule / Users / Audit / Feedback / FeatureIdeas / WallpaperSources / ReleaseNotes / Login / BindPassport
│   └── desktop/            Electron 桌面端
│       ├── scripts/        build-main / build-renderer / pack / build-bootstrap / channels.cjs
│       ├── build/          NSIS 安装器脚本与资源
│       └── release/<channel>/  打包产物
├── packages/shared/        共享类型、Zod 校验、常量（APP_VERSION / APP_VERSION_CODE）
├── deploy/                 nginx 片段、旧 SW、edge-tts 说明
├── .github/workflows/      build-exe.yml（桌面端 CI）
├── package.json / pnpm-workspace.yaml / tsconfig.base.json
└── README.md
```

## 7. 环境要求

- Node.js ≥ 20（CI 使用 Node 24；根 `package.json` engines 要求 `>=20`）
- pnpm 12.18.0（`packageManager` 字段锁定）
- MySQL 8.x（数据库名示例 `starflame-workboard`）
- 可选：Redis（多实例缓存失效、在线状态、设备事件与 Socket.IO 适配器）
- 可选：七牛云账号（图床 / 壁纸上传）、和风天气 API Key（天气）、本地 edge-tts（通知语音合成）

## 8. 快速开始

```bash
# 1. 安装依赖
pnpm install

# 2. 准备服务端环境变量（按需修改数据库、密钥、跨域域名等）
cp apps/server/.env.example apps/server/.env

# 3. 建表并写入种子数据（管理员账号由 SEED_USERNAME / SEED_PASSWORD 指定，默认 admin / admin123456）
pnpm build:shared
pnpm db:migrate
SEED_PASSWORD=your-password pnpm db:seed

# 4. 本地开发：先构建 shared，再并行启动 server(:3002) + web(:3031) + admin(:3032)
pnpm dev

# 或者分别启动
pnpm dev:server     # http://localhost:3002
pnpm dev:web        # http://localhost:3031
pnpm dev:admin      # http://localhost:3032

# 桌面端（需服务端与 web 已可用；内部会重建 shared 并启动 Electron）
pnpm dev:desktop
```

访问 `http://localhost:3031` 即可打开看板；后台在 `http://localhost:3032`。

> 首次登录后台后请立即修改默认管理员密码；生产环境务必替换 `JWT_SECRET`。

## 9. 环境变量

服务端读取 `apps/server/.env`（`apps/server/.env.example` 为模板）：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `PORT` | 否 | 服务端口，默认 3002 |
| `NODE_ENV` | 否 | `production` / 开发 |
| `DATABASE_URL` | 是 | MySQL 连接串，如 `mysql://user:pass@host:3306/starflame-workboard` |
| `JWT_SECRET` | 是 | JWT 签名密钥，务必改成 64 位随机串 |
| `ACCESS_TOKEN_TTL` | 否 | 访问令牌有效期，默认 `2h` |
| `REFRESH_TOKEN_DAYS` | 否 | 刷新令牌有效天数，默认 30 |
| `CORS_ORIGINS` | 是 | 允许的前端域名，逗号分隔 |
| `QINIU_ACCESS_KEY` / `QINIU_SECRET_KEY` / `QINIU_BUCKET` / `QINIU_DOMAIN` | 否 | 七牛云对象存储（图床 / 壁纸上传） |
| `QWEATHER_API_KEY` / `QWEATHER_API_HOST` | 否 | 和风天气密钥与主机（默认 `https://devapi.qweather.com`）；密钥只在服务端持有 |
| `QWEATHER_CACHE_TTL_MS` | 否 | 天气缓存毫秒，默认 1800000 |
| `LOG_LEVEL` | 否 | 日志级别，默认 `info` |
| `REDIS_URL` / `REDIS_PUBSUB_URL` | 否 | Redis 地址（未配置或连接失败时回退进程内模式） |
| `INSTANCE_ID` | 否 | 多实例标识，默认 `进程号-随机串` |
| `BOARD_CACHE_TTL_MS` | 否 | 看板缓存 TTL，默认 3000 |
| `TTS_EDGE_BIN` / `TTS_CACHE_DIR` / `TTS_MAX_TEXT` / `TTS_TIMEOUT_MS` / `TTS_MAX_CONCURRENCY` / `TTS_CACHE_MAX_BYTES` / `TTS_DEFAULT_VOICE` | 否 | 本地 edge-tts 语音合成（默认 `/opt/starflame-edge-tts/venv/bin/edge-tts`、临时目录缓存、1000 字、30s、并发 3、200MB、`zh-CN-YunxiNeural`） |
| `SEED_USERNAME` / `SEED_PASSWORD` | 否 | 仅 `db:seed` 使用，默认 `admin` / `admin123456` |

> 生产密钥只放 `.env` 或进程环境，不要写进代码、文档或提交到仓库。

## 10. 常用命令

在仓库根目录执行（也可进入子包执行 `pnpm dev` / `pnpm build`）：

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 构建 shared 后并行启动 server + web + admin |
| `pnpm dev:server` / `dev:web` / `dev:admin` | 单独启动某个服务（均会先构建 shared） |
| `pnpm dev:desktop` | 启动 Electron 桌面端开发 |
| `pnpm build` | 构建 shared 并按 workspace 顺序构建全部应用 |
| `pnpm typecheck` | 构建 shared 后执行各包类型检查 |
| `pnpm db:generate` | 根据 schema 生成 Drizzle 迁移 |
| `pnpm db:migrate` | 执行迁移（`apps/server/scripts/migrate.mjs`） |
| `pnpm db:seed` | 写入种子数据 |
| `pnpm --filter @starflame/server dev` | 直接以 tsx watch 启动服务端 |
| `pnpm --filter @starflame/web build` | 构建网页端（prebuild 会校验 mdi 子集与 shared 构建产物） |
| `pnpm --filter @starflame/admin build` | 构建管理后台（含 MPA postbuild） |

## 11. 数据库与迁移

- 表结构定义在 `apps/server/src/db/schema.ts`（Drizzle MySQL）：`users`、`refresh_tokens`、`classes`、`subjects`、`teachers`、`student_lists`、`students`、`homework`、`exams`、`exam_subjects`、`custom_cards`、`attendance_records`、`notices`、`notice_reads`、`notice_replies`、`global_announcements`、`global_announcement_dismissals`、`class_access_codes`、`class_members`、`devices`、`upload_assets`、`audit_logs`、`system_settings`、`feedback`、`feature_ideas`、`feature_votes`、`whiteboards` 等。
- Drizzle 配置：`apps/server/drizzle.config.ts`；迁移 SQL 在 `apps/server/drizzle/`。
- 修改 schema 后：

```bash
pnpm db:generate      # 生成新迁移 SQL
pnpm db:migrate       # 应用迁移
```

- `pnpm --filter @starflame/server db:push` 仅用于本地快速同步，生产请走迁移文件。
- 种子脚本会创建超级管理员（已存在同名用户则跳过）。

## 12. 构建

```bash
pnpm build
```

实际顺序与注意点：

1. `packages/shared` 必须先构建（`pnpm build:shared`）；根 `build` 已按此顺序。
2. `apps/server`：`tsc -p tsconfig.json` 输出到 `dist/`，运行用 `node dist/index.js`。
3. `apps/web`：Vite 构建多页产物；`prebuild` 自动运行 `scripts/check-mdi-subset.mjs` 与 `scripts/check-shared-build.mjs`，避免 shared 改动未落到产物导致线上 / 桌面端缺字段。
4. `apps/admin`：Vite 构建 + `scripts/postbuild-mpa.mjs`。
5. `apps/desktop`：主进程与渲染进程分别用 esbuild 打包；构建渲染进程时会先强制重建 shared（见 `apps/desktop/scripts/build-renderer.mjs`）。

单独构建示例：

```bash
pnpm build:shared
pnpm --filter @starflame/server build
pnpm --filter @starflame/web build
pnpm --filter @starflame/admin build
```

## 13. 桌面端构建与发布

### 13.1 通道矩阵

| 通道 | Electron | 架构 | 面向系统 | 产物 |
| --- | --- | --- | --- | --- |
| `win10-x64` | 33.4.11 | x64 | Windows 10 / 11 64 位 | `.exe` 安装包、`.zip` 便携版、`latest.yml` |
| `win10-ia32` | 33.4.11 | ia32 | Windows 10 / 11 32 位 | `.exe`、`.zip`、`latest.yml` |
| `win7-ia32` | 22.3.27 | ia32 | Windows 7 SP1 / 8 / 8.1（32 位与 64 位） | `.exe`、`.zip`、`latest.yml` |
| `linux-x64` | 33.4.11 | x64 | Linux x86_64 | AppImage（应用内更新）、deb |

通道定义在 `apps/desktop/scripts/channels.cjs`。构建机宿主平台限制：Windows 上只能出 Windows 包，Linux 上只能出 Linux 包。

### 13.2 本地打包

```bash
pnpm --filter @starflame/shared build
node apps/desktop/scripts/pack.mjs win10-x64
# 或：node apps/desktop/scripts/pack.mjs win10-ia32 / win7-ia32 / linux-x64 / all

# 引导安装器（Windows，需要 NSIS；CI 会在 win10-x64 任务里构建）
node apps/desktop/scripts/build-bootstrap.mjs
```

产物位于 `apps/desktop/release/<channel>/`；引导安装器在 `apps/desktop/release/bootstrap/StarflameWorkboard-Setup-<版本>-<构建号>.exe`。

安装器行为（见 `apps/desktop/build/starflame-installer.nsh`）：默认装到所选磁盘的 `StarFlame\StarFlameWorkboard`，C 盘落在 `%LOCALAPPDATA%`，不请求管理员权限；选盘页提示冰点还原环境建议装到非 C 盘。

### 13.3 更新机制

- 桌面端通过 electron-updater 从固定地址检查更新：`https://zyoss.starflameleap.com/download/update/<channel>/latest.yml`（七牛 CDN）。
- 自构建 1013 起，更新器按 `versionCode` 比较，版本号不高于本机清单的更新包会被拒绝（`apps/desktop/scripts/pack.mjs` 会校验与注入更新清单）。
- 上课时段内桌面端暂停静默更新，下课后 5 分钟自动继续；也可在更新弹窗手动「立即更新」。
- 每次发版必须严格递增 `APP_VERSION_CODE`（见下一节），否则客户端不会接收更新。

### 13.4 GitHub Actions

`.github/workflows/build-exe.yml`：在推送 `v*` 标签或手动触发时运行。矩阵构建 `win10-x64`、`win10-ia32`、`win7-ia32` 与 `linux-x64`，使用 Node 24、pnpm 12.18.0；`win10-x64` 额外构建引导安装器并生成 `Starflame-Workboard-Setup.exe`。打 `v*` 标签时会自动发布 GitHub Release 并上传所有产物；上传七牛 CDN 与更新清单需按发版流程另行执行。

### 13.5 发布下载

每个 GitHub / Gitee release 同时上传 `win10-x64` / `win10-ia32` / `win7-ia32` 的 `.exe` 与 `.zip` 便携版、引导安装器，以及 Linux 的 AppImage / deb；更新清单与安装包统一放在七牛 CDN 稳定目录。

## 14. 版本号规则

- 版本号单一来源：`packages/shared/src/constants.ts` 中的 `APP_VERSION`（语义版本，如 `1.5.1`）与 `APP_VERSION_CODE`（四位数字构建号，当前 `1030`）。
- 发版时同步更新：
  - `packages/shared/src/constants.ts` 的 `APP_VERSION` / `APP_VERSION_CODE`
  - `apps/desktop/package.json` 的 `version`
  - `apps/web/src/lib/changelog.ts` 中的更新日志
- 规则：`APP_VERSION_CODE` 必须为四位数字且每次发版严格递增；从 v1.2.0 = 1010 起递增（1.5.1 = 1030）。桌面端更新器按构建号判断新旧，不递增就不会收到更新。
- 桌面端通过 `app.getVersion()` 读取版本，经 `apps/web/src/lib/appVersion.ts` 的 `loadAppVersion()` 注入；网页端使用构建时注入的常量。
- 桌面端构建会用 `apps/desktop/scripts/build-renderer.mjs` 强制重建 shared；网页端 `prebuild` 会校验 shared 是否已构建。

## 15. 线上部署

线上为多站点结构（详见 [`deploy/README.md`](deploy/README.md)）：

| 站点 | 域名 | 目录 |
| --- | --- | --- |
| 网页端 | `https://zy.starflameleap.com/` | `/www/wwwroot/starflame-workboard-web` |
| 管理后台 | `https://zyadmin.starflameleap.com/` | `/www/wwwroot/starflame-workboard-admin` |
| API | `https://zyapi.starflameleap.com/` | `/www/wwwroot/starflame-workboard`（pm2 `starflame-workboard-api`，:3002） |

部署要点：

1. **同步时必须保留下载目录与兼容入口**：`apps/web/dist/` → web 目录的 rsync 需 `--exclude download --exclude desktop --exclude .user.ini --exclude assets/`；`download/` 是独立静态下载页，`desktop/` 是旧安装包更新兼容入口，均不能被 `--delete` 清掉。
2. **assets 单独同步且不带 `--delete`**：避免 CDN 仍返回旧版 `index.html` 时旧 hash 资源 404；HTML 入口必须 no-cache。
3. **网页端改动需同时同步北京主站与香港站点**（两处目录均为 `/www/wwwroot/starflame-workboard-web`），保证不同边缘拿到一致构建。
4. **nginx 片段备份在 `deploy/nginx/*.conf`**，改动时两边同步；`deploy/legacy-sw/sw.js` 负责旧域名 SW 清理与跳转。
5. **旧域名 301** 必须带 `Cache-Control: no-store`，`/sw.js` 不能 301，`/desktop/<channel>/...` 与 `/download` 保持可达。
6. 服务端构建后同步 `apps/server/dist/` 与 `packages/shared/dist/`，再 `pm2 restart starflame-workboard-api --update-env`。
7. `deploy/edge-tts/README.md` 提供本地 edge-tts 语音合成部署说明。

## 16. 安全与提交注意

- 本仓库不包含任何生产密钥：数据库口令、JWT 密钥、七牛密钥、和风天气 Key 等只通过环境变量注入；`.env` 已被忽略，不要提交。
- 不要提交证书、安装包 / 构建产物、日志、数据备份、`node_modules`、`.env*`。`.gitignore` 已按此规则配置。
- 用户反馈默认私密可见，公开 Issue / 讨论请勿粘贴学生隐私或密钥。
- 服务端统一使用 Zod 校验入参、Drizzle 参数化查询、`helmet`、`cors` 白名单（`CORS_ORIGINS`）；天气与 TTS 等第三方调用全部由服务端代理，密钥不下发前端。
- 设备接入使用「班级码 + 授权码」，授权码可在后台吊销 / 重置；生产环境请修改默认管理员密码并定期审计日志。
- 桌面端通道证书与签名材料仅本地 / CI 密钥管理，不入库。

## 17. 故障排查

| 现象 | 排查方向 |
| --- | --- |
| 改了 `packages/shared` 但页面 / 桌面端没生效 | 执行 `pnpm build:shared`；web 与 desktop 构建都会检查或重建 shared，开发时需重新构建 |
| 网页端白屏、资源 404 | 检查是否删掉了旧 hash 的 `assets/`；HTML 入口需 no-cache；按 `deploy/README.md` 重新同步 |
| 前端请求 CORS 报错 | 检查 `CORS_ORIGINS` 是否包含实际访问域名（含本地 `http://localhost:3031`、`3032`） |
| 服务端启动失败 / SQL 报表不存在 | 检查 `DATABASE_URL`、MySQL 可达性，并执行 `pnpm db:migrate` |
| 桌面端收不到更新 | 检查 `APP_VERSION_CODE` 是否严格递增、对应 channel 的 `latest.yml` 与安装包是否已上传到七牛 CDN、或校园网络是否可访问更新地址 |
| Windows 7 无法运行 | 使用 `win7-ia32` 通道（Electron 22.3.27）；确认安装包带 `win7` 标识、目标系统为 Win7 SP1 |
| Linux 打包缺少依赖 | Ubuntu 需安装 `fakeroot`、`dpkg`（CI 已安装） |
| 通知朗读无声音 | 检查 `TTS_EDGE_BIN` 与 edge-tts 是否可用、服务端 TTS 接口是否可访问、桌面端是否被静音 |

## 18. 贡献与许可证

- 欢迎提交 Issue / PR；改动较大时请先开 Issue 讨论。
- 开发约定：修改共享类型或校验时同步更新 `packages/shared` 并重新构建；发版遵循[版本号规则](#14-版本号规则)。
- **许可证**：[AGPL-3.0](LICENSE)。Copyright © 2022-2027 星焰工作室（StarFlame Studio）；原项目 Classworks 版权归其作者所有。
- 本项目基于 AGPL-3.0 开源：分发修改版（包括通过修改后的服务端对外提供网络服务，按 AGPL 语义视同分发）时，需公开相应的源代码。
- 闭源商业场景请通过官网联系维护者获取授权。

---

**星焰作业板** · 把今天交给大屏。

官网：<https://zy.starflameleap.com> ｜ 下载：<https://zy.starflameleap.com/download/> ｜ 开源：<https://github.com/StarFlame-Studio/StarFlame-Workboard>
