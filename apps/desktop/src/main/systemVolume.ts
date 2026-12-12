import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, ipcMain } from 'electron'
import { getLinuxSystemVolume, setLinuxSystemVolume } from './systemVolumeLinux'

/**
 * 系统主音量（Windows Core Audio）。
 *
 * 桌面端朗读通知时会把系统音量临时压低（上课 40%、下课后 70%），读完再恢复。
 * Electron 没有系统音量 API，这里用一段内嵌 C#（Add-Type）通过 COM 接口
 * IAudioEndpointVolume 读写「默认播放设备」的主音量，PowerShell 只当宿主。
 *
 * - 脚本首次调用时写到 userData 目录，之后复用，不随安装包更新丢失。
 * - 非 Windows 平台、PowerShell 缺失、脚本报错时一律静默降级（返回 null/false），
 *   调用方据此跳过压低音量，不影响朗读本身。
 */

/** 调音量用的 PowerShell 脚本（内容变了才重写，避免每次启动都写盘） */
const SCRIPT = `param([string]$Action = 'get', [int]$Level = 0)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class SfVolumeControl
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumeratorComObject { }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        int f();
        int g();
        int h();
        int i();
        int SetMasterVolumeLevelScalar(float level, Guid context);
        int j();
        int GetMasterVolumeLevelScalar(out float level);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        int Activate(ref Guid id, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object volume);
    }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        int f();
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    }

    private static IAudioEndpointVolume Endpoint()
    {
        IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
        IMMDevice device;
        // dataFlow = 0（播放设备）、role = 1（多媒体）
        enumerator.GetDefaultAudioEndpoint(0, 1, out device);
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object raw;
        // clsCtx = 23（CLSCTX_ALL）
        device.Activate(ref iid, 23, IntPtr.Zero, out raw);
        return (IAudioEndpointVolume)raw;
    }

    public static float Get()
    {
        float level;
        Endpoint().GetMasterVolumeLevelScalar(out level);
        return level;
    }

    public static void Set(float level)
    {
        Endpoint().SetMasterVolumeLevelScalar(level, Guid.Empty);
    }
}
'@

if ($Action -eq 'set') {
    $scalar = [single]($Level / 100.0)
    if ($scalar -lt 0) { $scalar = 0 }
    if ($scalar -gt 1) { $scalar = 1 }
    [SfVolumeControl]::Set($scalar)
    'ok'
}
else {
    $current = [SfVolumeControl]::Get()
    [string][int][Math]::Round($current * 100)
}
`

const SCRIPT_NAME = 'system-volume.ps1'
/** PowerShell 单次调用上限：正常 0.6~1.2 秒，卡住时别拖住朗读 */
const TIMEOUT_MS = 8000

let cachedPath: string | null = null
let chain: Promise<unknown> = Promise.resolve()

function supported(): boolean {
  return process.platform === 'win32'
}

/** 确保脚本已落盘，返回脚本路径；失败返回 null */
function scriptPath(): string | null {
  if (cachedPath && existsSync(cachedPath)) return cachedPath
  if (!supported()) return null
  try {
    const path = join(app.getPath('userData'), SCRIPT_NAME)
    const current = existsSync(path) ? readFileSync(path, 'utf8') : ''
    if (current !== SCRIPT) {
      mkdirSync(dirname(path), { recursive: true })
      // 带 BOM，Windows PowerShell 5.1 才不会把中文/特殊字符读成乱码
      writeFileSync(path, '\ufeff' + SCRIPT, 'utf8')
    }
    cachedPath = path
    return path
  } catch {
    return null
  }
}

function run(args: string[]): Promise<string> {
  const path = scriptPath()
  if (!path) return Promise.resolve('')
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path, ...args],
      { windowsHide: true, timeout: TIMEOUT_MS },
      (error, stdout) => {
        if (error) {
          resolve('')
          return
        }
        resolve(String(stdout).trim())
      },
    )
  })
}

/** 串行化：朗读前后的调音量不能交叉执行，否则「恢复」可能覆盖新一次「压低」 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task, task)
  chain = next.catch(() => undefined)
  return next
}

/** 读取系统主音量（0~100）；不支持或失败返回 null */
export function getSystemVolume(): Promise<number | null> {
  // Linux 走 wpctl/pactl/amixer，与 Windows 共用同一条串行队列
  if (process.platform === 'linux') return enqueue(getLinuxSystemVolume)
  if (!supported()) return Promise.resolve(null)
  return enqueue(async () => {
    const text = await run(['-Action', 'get'])
    const value = Number(text)
    if (!Number.isFinite(value) || value < 0 || value > 100) return null
    return Math.round(value)
  })
}

/** 设置系统主音量（0~100）；成功返回 true */
export function setSystemVolume(level: number): Promise<boolean> {
  if (process.platform === 'linux') {
    const target = Math.max(0, Math.min(100, Math.round(level)))
    return enqueue(() => setLinuxSystemVolume(target))
  }
  if (!supported()) return Promise.resolve(false)
  const target = Math.max(0, Math.min(100, Math.round(level)))
  return enqueue(async () => {
    const text = await run(['-Action', 'set', '-Level', String(target)])
    return text === 'ok'
  })
}

export function registerSystemVolumeIpc(): void {
  ipcMain.handle('sf:volume:get', () => getSystemVolume())
  ipcMain.handle('sf:volume:set', (_event, level: unknown) => {
    const value = typeof level === 'number' ? level : Number(level)
    if (!Number.isFinite(value)) return Promise.resolve(false)
    return setSystemVolume(value)
  })
}
