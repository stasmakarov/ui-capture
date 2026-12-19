import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, constants as fsConstants } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { log } from './log.ts'

export type FfmpegBinarySource = 'configured' | 'env' | 'bundled' | 'path'

export type FfmpegBinaryStatus = {
  found: boolean
  path: string | null
  version: string | null
  source: FfmpegBinarySource | null
}

export type FfmpegAvailability = {
  available: boolean
  ffmpeg: FfmpegBinaryStatus
  ffprobe: FfmpegBinaryStatus
  configuredPath: string | null
  configuredPathFound: boolean
}

export type FfmpegResolveOptions = {
  configuredFfmpegPath?: string | null
  configuredFfprobePath?: string | null
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  bundledDirs?: string[]
  /** Каталог resources упакованного Electron; `null` отключает автопоиск. */
  resourcesPath?: string | null
  execPath?: string
  moduleDir?: string
}

export type RunBinaryOptions = {
  binary: string
  args: string[]
  timeoutMs: number
  signal?: AbortSignal
  sessionId?: string
  collectStdout?: boolean
  maxStdoutBytes?: number
  cwd?: string
  /** Потоковый разбор stdout без накопления всего ответа в памяти. */
  onStdout?: (chunk: Buffer) => void
}

export type RunBinaryResult = {
  code: number | null
  stdout: Buffer
  stderr: string
  timedOut: boolean
  aborted: boolean
}

export class FfmpegError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'FfmpegError'
    this.status = status
  }
}

const VERSION_TIMEOUT_MS = 5_000
const DEFAULT_STDOUT_LIMIT = 8 * 1024 * 1024
const activeChildren = new Set<ChildProcess>()
const childrenBySession = new Map<string, Set<ChildProcess>>()

function binaryName(kind: 'ffmpeg' | 'ffprobe', platform: NodeJS.Platform): string {
  return platform === 'win32' ? `${kind}.exe` : kind
}

function moduleDir(): string {
  if (typeof __filename === 'string') return path.dirname(__filename)
  return path.dirname(fileURLToPath(import.meta.url))
}

function electronResourcesPath(): string | undefined {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resources?.trim() || undefined
}

/** Каталоги, где desktop-сборка и локальный репозиторий кладут ffmpeg/ffprobe. */
export function bundledFfmpegSearchDirs(options: FfmpegResolveOptions = {}): string[] {
  const env = options.env ?? process.env
  const dirs: string[] = []
  const fromEnv = env.UITRAINER_FFMPEG_DIR?.trim()
  if (fromEnv) dirs.push(fromEnv)
  const resources = options.resourcesPath === undefined ? electronResourcesPath() : options.resourcesPath?.trim()
  if (resources) dirs.push(path.join(resources, 'ffmpeg'))
  const execPath = options.execPath ?? process.execPath
  dirs.push(path.join(path.dirname(execPath), 'ffmpeg'))
  dirs.push(path.join(path.dirname(execPath), 'resources', 'ffmpeg'))
  const here = options.moduleDir ?? moduleDir()
  dirs.push(path.join(here, '..', 'ffmpeg'))
  dirs.push(path.join(here, '..', '..', 'desktop', 'ffmpeg'))
  dirs.push(path.join(here, 'ffmpeg'))
  return dirs
}

async function isExecutable(file: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    await access(file, platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK)
    return true
  } catch {
    return existsSync(file)
  }
}

function siblingBinary(file: string, kind: 'ffmpeg' | 'ffprobe', platform: NodeJS.Platform): string {
  return path.join(path.dirname(file), binaryName(kind, platform))
}

function candidatesFromConfigured(
  configured: string | null | undefined,
  kind: 'ffmpeg' | 'ffprobe',
  platform: NodeJS.Platform,
): string[] {
  const value = configured?.trim()
  if (!value) return []
  const resolved = path.resolve(value)
  const base = path.basename(resolved).toLowerCase()
  const ffmpegNames = platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg']
  const ffprobeNames = platform === 'win32' ? ['ffprobe.exe', 'ffprobe'] : ['ffprobe']
  if (kind === 'ffmpeg' && ffmpegNames.includes(base)) return [resolved]
  if (kind === 'ffprobe' && ffprobeNames.includes(base)) return [resolved]
  if (ffmpegNames.includes(base) || ffprobeNames.includes(base)) return [siblingBinary(resolved, kind, platform)]
  return [path.join(resolved, binaryName(kind, platform))]
}

function candidatesFromEnv(
  env: NodeJS.ProcessEnv,
  kind: 'ffmpeg' | 'ffprobe',
  platform: NodeJS.Platform,
): string[] {
  const specific = (kind === 'ffmpeg' ? env.UITRAINER_FFMPEG_PATH : env.UITRAINER_FFPROBE_PATH)?.trim()
  const shared = env.UITRAINER_FFMPEG_PATH?.trim()
  const values = [specific, kind === 'ffprobe' ? shared : undefined].filter((item): item is string => Boolean(item))
  const out: string[] = []
  for (const value of values) out.push(...candidatesFromConfigured(value, kind, platform))
  return out
}

async function firstExisting(candidates: string[], platform: NodeJS.Platform): Promise<string | null> {
  const seen = new Set<string>()
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    if (seen.has(resolved)) continue
    seen.add(resolved)
    if (await isExecutable(resolved, platform)) return resolved
  }
  return null
}

async function findOnPath(kind: 'ffmpeg' | 'ffprobe', env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Promise<string | null> {
  const pathValue = env.PATH ?? env.Path ?? ''
  const names = platform === 'win32'
    ? [binaryName(kind, platform), kind]
    : [kind]
  const dirs = pathValue.split(path.delimiter).filter(Boolean)
  const candidates: string[] = []
  for (const dir of dirs) {
    for (const name of names) candidates.push(path.join(dir, name))
  }
  return firstExisting(candidates, platform)
}

export async function resolveFfmpegBinary(
  kind: 'ffmpeg' | 'ffprobe',
  options: FfmpegResolveOptions = {},
): Promise<{ path: string; source: FfmpegBinarySource } | null> {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const configured = kind === 'ffmpeg' ? options.configuredFfmpegPath : (options.configuredFfprobePath ?? options.configuredFfmpegPath)
  const configuredHit = await firstExisting(candidatesFromConfigured(configured, kind, platform), platform)
  if (configuredHit) return { path: configuredHit, source: 'configured' }
  const envHit = await firstExisting(candidatesFromEnv(env, kind, platform), platform)
  if (envHit) return { path: envHit, source: 'env' }
  const bundledDirs = options.bundledDirs ?? bundledFfmpegSearchDirs(options)
  const bundledHit = await firstExisting(
    bundledDirs.map((dir) => path.join(dir, binaryName(kind, platform))),
    platform,
  )
  if (bundledHit) return { path: bundledHit, source: 'bundled' }
  const pathHit = await findOnPath(kind, env, platform)
  if (pathHit) return { path: pathHit, source: 'path' }
  return null
}

function parseVersion(output: string): string | null {
  const match = output.match(/version\s+([^\s]+)/i)
  return match?.[1] ?? null
}

async function readBinaryVersion(binary: string): Promise<string | null> {
  try {
    const result = await runBinary({
      binary,
      args: ['-version'],
      timeoutMs: VERSION_TIMEOUT_MS,
      collectStdout: true,
      maxStdoutBytes: 64 * 1024,
    })
    return parseVersion(`${result.stdout.toString('utf8')}\n${result.stderr}`)
  } catch {
    return null
  }
}

export async function checkFfmpegAvailability(options: FfmpegResolveOptions = {}): Promise<FfmpegAvailability> {
  const configuredPath = options.configuredFfmpegPath?.trim() || null
  const ffmpegResolved = await resolveFfmpegBinary('ffmpeg', options)
  const ffprobeResolved = await resolveFfmpegBinary('ffprobe', options)
  const ffmpeg: FfmpegBinaryStatus = ffmpegResolved
    ? {
        found: true,
        path: ffmpegResolved.path,
        version: await readBinaryVersion(ffmpegResolved.path),
        source: ffmpegResolved.source,
      }
    : { found: false, path: null, version: null, source: null }
  const ffprobe: FfmpegBinaryStatus = ffprobeResolved
    ? {
        found: true,
        path: ffprobeResolved.path,
        version: await readBinaryVersion(ffprobeResolved.path),
        source: ffprobeResolved.source,
      }
    : { found: false, path: null, version: null, source: null }
  let configuredPathFound = false
  if (configuredPath) {
    const platform = options.platform ?? process.platform
    configuredPathFound = (await firstExisting(candidatesFromConfigured(configuredPath, 'ffmpeg', platform), platform)) !== null
  }
  return {
    available: Boolean(ffmpeg.found && ffprobe.found && ffmpeg.version && ffprobe.version),
    ffmpeg,
    ffprobe,
    configuredPath,
    configuredPathFound,
  }
}

function trackChild(child: ChildProcess, sessionId?: string): void {
  activeChildren.add(child)
  if (!sessionId) return
  let set = childrenBySession.get(sessionId)
  if (!set) {
    set = new Set()
    childrenBySession.set(sessionId, set)
  }
  set.add(child)
}

function untrackChild(child: ChildProcess, sessionId?: string): void {
  activeChildren.delete(child)
  if (!sessionId) return
  const set = childrenBySession.get(sessionId)
  if (!set) return
  set.delete(child)
  if (set.size === 0) childrenBySession.delete(sessionId)
}

function killChild(child: ChildProcess): void {
  if (child.killed || child.exitCode !== null) return
  try {
    child.kill('SIGTERM')
  } catch {
    /* процесс уже завершился */
  }
  setTimeout(() => {
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill('SIGKILL')
      } catch {
        /* процесс уже завершился */
      }
    }
  }, 1500).unref()
}

export function killTrackedFfmpegProcesses(sessionId?: string): void {
  const targets = sessionId ? [...(childrenBySession.get(sessionId) ?? [])] : [...activeChildren]
  for (const child of targets) killChild(child)
}

export function activeFfmpegProcessCount(sessionId?: string): number {
  if (sessionId) return childrenBySession.get(sessionId)?.size ?? 0
  return activeChildren.size
}

export async function runBinary(options: RunBinaryOptions): Promise<RunBinaryResult> {
  if (options.signal?.aborted) {
    throw new FfmpegError(499, 'Операция отменена')
  }
  const collectStdout = options.collectStdout !== false && !options.onStdout
  const pipeStdout = collectStdout || Boolean(options.onStdout)
  const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_STDOUT_LIMIT
  return new Promise((resolve, reject) => {
    const child = spawn(options.binary, options.args, {
      cwd: options.cwd,
      env: process.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', pipeStdout ? 'pipe' : 'ignore', 'pipe'],
    })
    trackChild(child, options.sessionId)
    const stdoutChunks: Buffer[] = []
    let stdoutSize = 0
    const stderrChunks: Buffer[] = []
    let stderrSize = 0
    let timedOut = false
    let aborted = false
    let settled = false

    const finish = (error?: Error, result?: RunBinaryResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      untrackChild(child, options.sessionId)
      if (error) reject(error)
      else if (result) resolve(result)
    }

    const onAbort = () => {
      aborted = true
      killChild(child)
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const timer = setTimeout(() => {
      timedOut = true
      killChild(child)
    }, options.timeoutMs)
    timer.unref()

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutSize += chunk.length
      if (collectStdout && stdoutSize > maxStdoutBytes) {
        killChild(child)
        finish(new FfmpegError(500, 'Слишком большой ответ внешней программы'))
        return
      }
      if (options.onStdout) {
        try {
          options.onStdout(chunk)
        } catch (error) {
          killChild(child)
          finish(error instanceof Error ? error : new FfmpegError(500, String(error)))
        }
        return
      }
      stdoutChunks.push(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrSize >= 64 * 1024) return
      stderrChunks.push(chunk)
      stderrSize += chunk.length
    })
    child.on('error', (error) => {
      finish(new FfmpegError(500, error.message))
    })
    child.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks)
      const stderr = Buffer.concat(stderrChunks).toString('utf8')
      if (aborted) {
        finish(new FfmpegError(499, 'Операция отменена'))
        return
      }
      if (timedOut) {
        finish(new FfmpegError(504, 'Превышено время ожидания внешней программы'))
        return
      }
      finish(undefined, { code, stdout, stderr, timedOut, aborted })
    })
  })
}

export async function requireFfmpegBinaries(options: FfmpegResolveOptions = {}): Promise<{ ffmpeg: string; ffprobe: string }> {
  const availability = await checkFfmpegAvailability(options)
  if (!availability.available || !availability.ffmpeg.path || !availability.ffprobe.path) {
    throw new FfmpegError(503, 'Не найдены ffmpeg и ffprobe. Укажите путь в настройках или установите ffmpeg.')
  }
  return { ffmpeg: availability.ffmpeg.path, ffprobe: availability.ffprobe.path }
}

export async function probeMediaFile(
  file: string,
  options: FfmpegResolveOptions & { timeoutMs?: number; signal?: AbortSignal; sessionId?: string } = {},
): Promise<unknown> {
  const { ffprobe } = await requireFfmpegBinaries(options)
  const result = await runBinary({
    binary: ffprobe,
    args: ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file],
    timeoutMs: options.timeoutMs ?? 30_000,
    signal: options.signal,
    sessionId: options.sessionId,
    collectStdout: true,
    maxStdoutBytes: 2 * 1024 * 1024,
  })
  if (result.code !== 0) {
    log.warn('ffprobe отклонил файл', { sessionId: options.sessionId ?? null, code: result.code })
    throw new FfmpegError(400, 'Не удалось прочитать видео. Проверьте формат файла.')
  }
  try {
    return JSON.parse(result.stdout.toString('utf8')) as unknown
  } catch {
    throw new FfmpegError(400, 'Не удалось разобрать сведения о видео')
  }
}
