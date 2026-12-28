import path from 'node:path'

/**
 * Каталог хранения .studio-platform.json.
 * В десктопной студии задаётся через UITRAINER_PLATFORM_DIR (AppData/userData),
 * чтобы не писать токен в «Документы», где Windows Defender может блокировать запись.
 */
export function platformDirFromEnv(): string | undefined {
  const value = process.env.UITRAINER_PLATFORM_DIR?.trim()
  return value ? path.resolve(value) : undefined
}

/**
 * Токен платформы лежит в UITRAINER_PLATFORM_DIR (или в папке данных — родителе lessons).
 * Каталог lessons отдаётся по GET /lessons, поэтому файл нельзя класть внутрь него.
 */
export function platformFile(lessonsDir: string, platformDir?: string): string {
  const base = platformDir?.trim() ? path.resolve(platformDir) : platformDirFromEnv()
  if (base) return path.join(base, '.studio-platform.json')
  return path.join(path.dirname(path.resolve(lessonsDir)), '.studio-platform.json')
}

/** Прежние места хранения (папка данных и каталог lessons). Читаются только для миграции. */
export function legacyPlatformFiles(lessonsDir: string, platformDir?: string): string[] {
  const target = path.resolve(platformFile(lessonsDir, platformDir))
  const candidates = [
    path.join(path.dirname(path.resolve(lessonsDir)), '.studio-platform.json'),
    path.join(path.resolve(lessonsDir), '.studio-platform.json'),
  ]
  const unique: string[] = []
  for (const item of candidates) {
    const resolved = path.resolve(item)
    if (resolved !== target && !unique.includes(resolved)) unique.push(resolved)
  }
  return unique
}

/** Прежнее место (внутри каталога уроков). Читается только чтобы перенести файл. */
export function legacyPlatformFile(lessonsDir: string): string {
  return path.join(path.resolve(lessonsDir), '.studio-platform.json')
}
