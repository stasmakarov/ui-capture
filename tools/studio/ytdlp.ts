import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, chmod, constants as fsConstants, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { log } from './log.ts'

const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024

export type YtdlpBinarySource = 'configured' | 'env' | 'bundled' | 'cached' | 'path' | 'downloaded'

export type YtdlpBinaryStatus = {
  found: boolean
  path: string | null
  version: string | null
  source: YtdlpBinarySource | null
}

export type YtdlpAvailability = {
  available: boolean
  ytdlp: YtdlpBinaryStatus
  configuredPath: string | null
  configuredPathFound: boolean
}

export type YtdlpResolveOptions = {
  configuredYtdlpPath?: string | null
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  bundledDirs?: string[]
  resourcesPath?: string | null
  execPath?: string
  moduleDir?: string
  cacheDir?: string | null
}

export class YtdlpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'YtdlpError'
    this.status = status
  }
}

export const YTDLP_RELEASE = '2026.12.12'
export const YTDLP_MAX_HEIGHT = 1080

const VERSION_TIMEOUT_MS = 8_000
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000
const activeChildren = new Set<ChildProcess>()
const childrenBySession = new Map<string, Set<ChildProcess>>()

const ARTIFACTS: Record<string, { file: string; sha256: string; urlName: string }> = {
  'win32-x64': {
    file: 'yt-dlp.exe',
    urlName: 'yt-dlp.exe',
    sha256: '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6',
  },
  'linux-x64': {
    file: 'yt-dlp',
    urlName: 'yt-dlp_linux',
    sha256: '37490532c844b62736f0625b355ef7af7f9006ffc7a7fcb51a4a0edd07294367',
  },
}

function binaryName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
}

function moduleDir(): string {
  if (typeof __filename === 'string') return path.dirname(__filename)
  return path.dirname(fileURLToPath(import.meta.url))
}

function electronResourcesPath(): string | undefined {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resources?.trim() || undefined
}

export function bundledYtdlpSearchDirs(options: YtdlpResolveOptions = {}): string[] {
  const env = options.env ?? process.env
  const dirs: string[] = []
  const fromEnv = env.UITRAINER_YTDLP_DIR?.trim()
  if (fromEnv) dirs.push(fromEnv)
  const resources = options.resourcesPath === undefined ? electronResourcesPath() : options.resourcesPath?.trim()
  if (resources) dirs.push(path.join(resources, 'ytdlp'))
  const execPath = options.execPath ?? process.execPath
  dirs.push(path.join(path.dirname(execPath), 'ytdlp'))
  dirs.push(path.join(path.dirname(execPath), 'resources', 'ytdlp'))
  const here = options.moduleDir ?? moduleDir()
  dirs.push(path.join(here, '..', 'ytdlp'))
  dirs.push(path.join(here, '..', '..', 'desktop', 'ytdlp'))
  dirs.push(path.join(here, 'ytdlp'))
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

function candidatesFromConfigured(configured: string | null | undefined, platform: NodeJS.Platform): string[] {
  const value = configured?.trim()
  if (!value) return []
  const resolved = path.resolve(value)
  const base = path.basename(resolved).toLowerCase()
  const names = platform === 'win32' ? ['yt-dlp.exe', 'yt-dlp'] : ['yt-dlp']
  if (names.includes(base)) return [resolved]
  return [path.join(resolved, binaryName(platform))]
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

async function findOnPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Promise<string | null> {
  const pathValue = env.PATH ?? env.Path ?? ''
  const names = platform === 'win32' ? [binaryName(platform), 'yt-dlp'] : ['yt-dlp']
  const dirs = pathValue.split(path.delimiter).filter(Boolean)
  const candidates: string[] = []
  for (const dir of dirs) {
    for (const name of names) candidates.push(path.join(dir, name))
  }
  return firstExisting(candidates, platform)
}

function cacheBinaryPath(options: YtdlpResolveOptions): string | null {
  const dir = options.cacheDir?.trim() || (options.env ?? process.env).UITRAINER_YTDLP_CACHE?.trim()
  if (!dir) return null
  return path.join(dir, binaryName(options.platform ?? process.platform))
}

export async function resolveYtdlpBinary(
  options: YtdlpResolveOptions = {},
): Promise<{ path: string; source: YtdlpBinarySource } | null> {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const configuredHit = await firstExisting(candidatesFromConfigured(options.configuredYtdlpPath, platform), platform)
  if (configuredHit) return { path: configuredHit, source: 'configured' }
  const envPath = env.UITRAINER_YTDLP_PATH?.trim()
  if (envPath) {
    const envHit = await firstExisting(candidatesFromConfigured(envPath, platform), platform)
    if (envHit) return { path: envHit, source: 'env' }
  }
  const bundledDirs = options.bundledDirs ?? bundledYtdlpSearchDirs(options)
  const bundledHit = await firstExisting(
    bundledDirs.map((dir) => path.join(dir, binaryName(platform))),
    platform,
  )
  if (bundledHit) return { path: bundledHit, source: 'bundled' }
  const cached = cacheBinaryPath(options)
  if (cached) {
    const cachedHit = await firstExisting([cached], platform)
    if (cachedHit) return { path: cachedHit, source: 'cached' }
  }
  const pathHit = await findOnPath(env, platform)
  if (pathHit) return { path: pathHit, source: 'path' }
  return null
}

function parseVersion(output: string): string | null {
  const match = output.match(/(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)/)
  return match?.[1] ?? (output.trim() ? output.trim().split(/\s+/)[0] ?? null : null)
}

async function readBinaryVersion(binary: string): Promise<string | null> {
  try {
    const result = await runYtdlp({
      binary,
      args: ['--version'],
      timeoutMs: VERSION_TIMEOUT_MS,
    })
    return parseVersion(`${result.stdout}\n${result.stderr}`)
  } catch {
    return null
  }
}

export async function checkYtdlpAvailability(options: YtdlpResolveOptions = {}): Promise<YtdlpAvailability> {
  const configuredPath = options.configuredYtdlpPath?.trim() || null
  const resolved = await resolveYtdlpBinary(options)
  const ytdlp: YtdlpBinaryStatus = resolved
    ? {
        found: true,
        path: resolved.path,
        version: await readBinaryVersion(resolved.path),
        source: resolved.source,
      }
    : { found: false, path: null, version: null, source: null }
  let configuredPathFound = false
  if (configuredPath) {
    const platform = options.platform ?? process.platform
    configuredPathFound = (await firstExisting(candidatesFromConfigured(configuredPath, platform), platform)) !== null
  }
  return {
    available: Boolean(ytdlp.found && ytdlp.version),
    ytdlp,
    configuredPath,
    configuredPathFound,
  }
}

function artifactFor(platform: NodeJS.Platform, arch: string): { file: string; sha256: string; urlName: string } | null {
  if (platform === 'win32' && (arch === 'x64' || arch === 'x86_64')) return ARTIFACTS['win32-x64'] ?? null
  if (platform === 'linux' && (arch === 'x64' || arch === 'x86_64')) return ARTIFACTS['linux-x64'] ?? null
  return null
}

export async function downloadYtdlpBinary(cacheDir: string, options: { platform?: NodeJS.Platform; arch?: string } = {}): Promise<string> {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const artifact = artifactFor(platform, arch)
  if (!artifact) throw new YtdlpError(503, 'Не удалось скачать yt-dlp для этой системы')
  await mkdir(cacheDir, { recursive: true })
  const dest = path.join(cacheDir, artifact.file)
  const url = `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_RELEASE}/${artifact.urlName}`
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new YtdlpError(503, 'Не удалось скачать yt-dlp')
  const bytes = Buffer.from(await response.arrayBuffer())
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (digest !== artifact.sha256) throw new YtdlpError(503, 'Контрольная сумма yt-dlp не совпала')
  await writeFile(dest, bytes)
  if (platform !== 'win32') await chmod(dest, 0o755)
  return dest
}

export async function ensureYtdlpBinary(options: YtdlpResolveOptions = {}): Promise<string> {
  const existing = await resolveYtdlpBinary(options)
  if (existing) return existing.path
  const cacheDir = options.cacheDir?.trim() || (options.env ?? process.env).UITRAINER_YTDLP_CACHE?.trim()
  if (!cacheDir) {
    throw new YtdlpError(503, 'Не найден yt-dlp. Он нужен для ссылок YouTube, Rutube и VK Видео.')
  }
  if ((options.env ?? process.env).UITRAINER_YTDLP_AUTO_DOWNLOAD === '0') {
    throw new YtdlpError(503, 'Не найден yt-dlp. Он нужен для ссылок YouTube, Rutube и VK Видео.')
  }
  log.info('Скачиваю yt-dlp', { cacheDir })
  const downloaded = await downloadYtdlpBinary(cacheDir, { platform: options.platform })
  return downloaded
}

export function buildYtdlpDownloadArgs(input: {
  url: string
  outputTemplate: string
  maxHeight?: number
  ffmpegDir?: string | null
}): string[] {
  const height = input.maxHeight ?? YTDLP_MAX_HEIGHT
  const format = [
    `bv*[height<=${height}][ext=mp4]+ba[ext=m4a]`,
    `b[height<=${height}][ext=mp4]`,
    `bv*[height<=${height}]+ba`,
    `b[height<=${height}]`,
    'b',
  ].join('/')
  const args = [
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--no-mtime',
    '--restrict-filenames',
    '-f', format,
    '--merge-output-format', 'mp4',
    '--max-filesize', String(MAX_VIDEO_BYTES),
    '--socket-timeout', '30',
    '--retries', '3',
    '-o', input.outputTemplate,
  ]
  if (input.ffmpegDir) args.push('--ffmpeg-location', input.ffmpegDir)
  args.push(input.url)
  return args
}

export function mapYtdlpFailure(stderr: string, code: number | null): YtdlpError {
  const text = stderr.toLowerCase()
  if (/private video|this video is private|login required|sign in| members-only|подтвердите|авториз/i.test(stderr)) {
    return new YtdlpError(400, 'Видео по ссылке закрыто или требует входа в аккаунт')
  }
  if (/not available in your country|available in your country|geo[- ]?restrict|blocked in your country|недоступно в вашем регионе/i.test(stderr)) {
    return new YtdlpError(400, 'Видео недоступно в вашем регионе')
  }
  if (/video unavailable|has been removed|does not exist|http error 404|unable to extract/i.test(text)) {
    return new YtdlpError(400, 'Видео по ссылке недоступно или удалено')
  }
  if (/ffmpeg|ffprobe/.test(text) && /not found|no such file/.test(text)) {
    return new YtdlpError(503, 'Для скачивания с видеохостинга нужны ffmpeg и ffprobe')
  }
  if (code === null) return new YtdlpError(500, 'Не удалось скачать видео по ссылке')
  return new YtdlpError(400, 'Не удалось скачать видео с видеохостинга. Проверьте ссылку.')
}

export function parseYtdlpProgress(line: string): number | null {
  const match = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/)
  if (!match?.[1]) return null
  const value = Number(match[1])
  if (!Number.isFinite(value)) return null
  return Math.max(0, Math.min(100, value))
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

export function killTrackedYtdlpProcesses(sessionId?: string): void {
  const targets = sessionId ? [...(childrenBySession.get(sessionId) ?? [])] : [...activeChildren]
  for (const child of targets) killChild(child)
}

type RunResult = { code: number | null; stdout: string; stderr: string }

async function runYtdlp(options: {
  binary: string
  args: string[]
  timeoutMs: number
  signal?: AbortSignal
  sessionId?: string
  cwd?: string
  onStdout?: (line: string) => void
  onStderr?: (line: string) => void
}): Promise<RunResult> {
  if (options.signal?.aborted) throw new YtdlpError(499, 'Операция отменена')
  return new Promise((resolve, reject) => {
    const child = spawn(options.binary, options.args, {
      cwd: options.cwd,
      env: process.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    trackChild(child, options.sessionId)
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false
    let settled = false
    const finish = (error?: Error, result?: RunResult) => {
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

    const consume = (chunk: Buffer, target: 'stdout' | 'stderr') => {
      const text = chunk.toString('utf8')
      if (target === 'stdout') stdout = (stdout + text).slice(-64 * 1024)
      else stderr = (stderr + text).slice(-64 * 1024)
      const lines = text.split(/\r?\n/)
      for (const line of lines) {
        if (!line) continue
        if (target === 'stdout') options.onStdout?.(line)
        else options.onStderr?.(line)
      }
    }
    child.stdout?.on('data', (chunk: Buffer) => consume(chunk, 'stdout'))
    child.stderr?.on('data', (chunk: Buffer) => consume(chunk, 'stderr'))
    child.on('error', (error) => finish(new YtdlpError(500, error.message)))
    child.on('close', (code) => {
      if (aborted) {
        finish(new YtdlpError(499, 'Операция отменена'))
        return
      }
      if (timedOut) {
        finish(new YtdlpError(504, 'Превышено время ожидания скачивания видео'))
        return
      }
      finish(undefined, { code, stdout, stderr })
    })
  })
}

export async function downloadWithYtdlp(options: {
  url: string
  destDir: string
  outputName?: string
  resolveOptions?: YtdlpResolveOptions
  ffmpegPath?: string | null
  signal?: AbortSignal
  sessionId?: string
  onProgress?: (percent: number, line: string) => void
}): Promise<{ file: string }> {
  const binary = await ensureYtdlpBinary(options.resolveOptions)
  await mkdir(options.destDir, { recursive: true })
  const outputName = options.outputName ?? 'source.%(ext)s'
  const outputTemplate = path.join(options.destDir, outputName)
  const ffmpegDir = options.ffmpegPath ? path.dirname(options.ffmpegPath) : null
  const args = buildYtdlpDownloadArgs({
    url: options.url,
    outputTemplate,
    ffmpegDir,
  })
  const result = await runYtdlp({
    binary,
    args,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    signal: options.signal,
    sessionId: options.sessionId,
    cwd: options.destDir,
    onStdout: (line) => {
      const percent = parseYtdlpProgress(line)
      if (percent !== null) options.onProgress?.(percent, line)
    },
    onStderr: (line) => {
      const percent = parseYtdlpProgress(line)
      if (percent !== null) options.onProgress?.(percent, line)
    },
  })
  if (result.code !== 0) {
    throw mapYtdlpFailure(`${result.stdout}\n${result.stderr}`, result.code)
  }
  const { readdir } = await import('node:fs/promises')
  const names = await readdir(options.destDir)
  const video = names.find((name) => /\.(mp4|mkv|webm|mov)$/i.test(name))
  if (!video) throw new YtdlpError(400, 'yt-dlp не сохранил видеофайл')
  return { file: path.join(options.destDir, video) }
}

export async function readConfiguredYtdlpPath(lessonsDir: string): Promise<string> {
  try {
    const parsed = JSON.parse(await readFile(path.join(lessonsDir, '.studio-settings.json'), 'utf8')) as {
      ytdlpPath?: unknown
    }
    return typeof parsed.ytdlpPath === 'string' ? parsed.ytdlpPath.trim() : ''
  } catch {
    return ''
  }
}
