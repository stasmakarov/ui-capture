import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import {
  applyCacheEnv,
  cacheRoot as resolveCacheRoot,
  parseStudioConfig,
  resolveConfiguredDataDir,
  resolveDefaultDataDir,
} from '../../tools/studio/studioPaths.ts'

const execFileAsync = promisify(execFile)

export type StudioConfig = {
  dataDir: string
  port: number
  oneDriveWarningDismissed: boolean
}

const REG_KEY = 'HKCU\\Software\\uitrainer Studio'

export function configPath(): string {
  return path.join(app.getPath('userData'), 'config.json')
}

export function defaultDataDir(): string {
  return resolveDefaultDataDir({
    env: process.env,
    userData: app.getPath('userData'),
  })
}

export function cacheRoot(): string {
  return resolveCacheRoot({
    platform: process.platform,
    env: process.env,
    userData: app.getPath('userData'),
  })
}

export async function readConfig(): Promise<StudioConfig> {
  const userData = app.getPath('userData')
  const documentsDir = app.getPath('documents')
  try {
    const parsed = JSON.parse(await readFile(configPath(), 'utf8')) as unknown
    const base = parseStudioConfig(parsed, { dataDir: defaultDataDir(), port: 44731 })
    const resolved = resolveConfiguredDataDir({
      configuredDataDir: base.dataDir,
      documentsDir,
      userData,
      env: process.env,
      platform: process.platform,
    })
    const next: StudioConfig = { ...base, dataDir: resolved.dataDir }
    if (resolved.migrated) {
      await writeConfig(next).catch(() => undefined)
    }
    return next
  } catch {
    const fromReg = await readInstallerRegistry()
    const resolved = resolveConfiguredDataDir({
      configuredDataDir: fromReg.dataDir,
      documentsDir,
      userData,
      env: process.env,
      platform: process.platform,
    })
    const config: StudioConfig = {
      dataDir: resolved.dataDir,
      port: fromReg.port ?? 44731,
      oneDriveWarningDismissed: false,
    }
    await writeConfig(config)
    return config
  }
}

export async function writeConfig(config: StudioConfig): Promise<void> {
  const dir = path.dirname(configPath())
  await mkdir(dir, { recursive: true })
  await writeFile(configPath(), JSON.stringify(config, null, 2))
}

async function readInstallerRegistry(): Promise<Partial<StudioConfig>> {
  if (process.platform !== 'win32') return {}
  try {
    const { stdout } = await execFileAsync('reg', ['query', REG_KEY])
    const dataDir = stdout.match(/DataDir\s+REG_SZ\s+(.+)/i)?.[1]?.trim()
    const portRaw = stdout.match(/Port\s+REG_SZ\s+(\d+)/i)?.[1]
    const port = portRaw ? Number(portRaw) : undefined
    return {
      dataDir: dataDir && dataDir.length > 0 ? dataDir : undefined,
      port: port != null && Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : undefined,
    }
  } catch {
    return {}
  }
}

export function applyDataEnv(config: StudioConfig): { lessonsDir: string; capturesDir: string; platformDir: string; modelDir: string; browsersDir: string } {
  const dataDir = process.env.UITRAINER_DATA_DIR?.trim() || config.dataDir
  const lessonsDir = path.join(dataDir, 'lessons')
  const capturesDir = path.join(dataDir, 'captures')
  const platformDir = app.getPath('userData')
  const applied = applyCacheEnv({
    platform: process.platform,
    env: process.env,
    userData: platformDir,
  })
  process.env.UITRAINER_PLATFORM_DIR = platformDir
  process.env.UITRAINER_STUDIO_VERSION = app.getVersion()
  return { lessonsDir, capturesDir, platformDir, modelDir: applied.modelDir, browsersDir: applied.browsersDir }
}
