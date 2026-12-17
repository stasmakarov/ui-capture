import path from 'node:path'

export type StudioConfigFields = {
  dataDir: string
  port: number
  oneDriveWarningDismissed: boolean
}

export function parseStudioConfig(raw: unknown, defaults: { dataDir: string; port: number }): StudioConfigFields {
  const parsed = (raw ?? {}) as Partial<StudioConfigFields>
  const port = Number(parsed.port)
  return {
    dataDir: typeof parsed.dataDir === 'string' && parsed.dataDir.trim() ? parsed.dataDir : defaults.dataDir,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : defaults.port,
    oneDriveWarningDismissed: parsed.oneDriveWarningDismissed === true,
  }
}

export function cacheRoot(input: { platform: string; env: NodeJS.ProcessEnv; userData: string }): string {
  if (input.platform === 'win32') {
    const local = input.env.LOCALAPPDATA
    if (local) return path.join(local, 'uitrainer')
    return path.join(input.userData, 'cache')
  }
  return path.join(input.userData, 'cache')
}

export function resolveCacheDirs(input: { platform: string; env: NodeJS.ProcessEnv; userData: string }): {
  cacheRoot: string
  modelDir: string
  browsersDir: string
} {
  const root = cacheRoot(input)
  return {
    cacheRoot: root,
    modelDir: path.join(root, 'models'),
    browsersDir: path.join(root, 'playwright-browsers'),
  }
}

export function applyCacheEnv(input: {
  platform: string
  env: NodeJS.ProcessEnv
  userData: string
}): { modelDir: string; browsersDir: string } {
  const dirs = resolveCacheDirs(input)
  if (input.env.UITRAINER_MODEL_DIR === undefined) input.env.UITRAINER_MODEL_DIR = dirs.modelDir
  if (input.env.PLAYWRIGHT_BROWSERS_PATH === undefined) input.env.PLAYWRIGHT_BROWSERS_PATH = dirs.browsersDir
  return {
    modelDir: input.env.UITRAINER_MODEL_DIR,
    browsersDir: input.env.PLAYWRIGHT_BROWSERS_PATH,
  }
}

export function studioBrowserProfileDir(studioDataDir: string): string {
  return path.join(studioDataDir, 'browser-profile')
}

export function isInsideOneDrive(dir: string, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): boolean {
  if (platform !== 'win32') return false
  const normalized = dir.replace(/\\/g, '/')
  const roots = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial]
  const lower = normalized.toLowerCase()
  for (const root of roots) {
    if (!root) continue
    const prefix = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    if (lower === prefix || lower.startsWith(`${prefix}/`)) return true
  }
  return /(^|\/)onedrive( - .+)?(\/|$)/i.test(normalized)
}
