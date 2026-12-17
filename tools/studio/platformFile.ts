import path from 'node:path'

/**
 * Токен платформы лежит в папке данных — родителе каталога lessons.
 * Каталог lessons отдаётся по GET /lessons, поэтому файл нельзя класть внутрь него.
 */
export function platformFile(lessonsDir: string): string {
  return path.join(path.dirname(path.resolve(lessonsDir)), '.studio-platform.json')
}

/** Прежнее место (внутри каталога уроков). Читается только чтобы перенести файл. */
export function legacyPlatformFile(lessonsDir: string): string {
  return path.join(path.resolve(lessonsDir), '.studio-platform.json')
}
