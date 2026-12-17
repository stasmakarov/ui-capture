import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export class UpdateFeedConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpdateFeedConfigError'
  }
}

/** Подставляется esbuild из UITRAINER_UPDATE_URL при сборке desktop. */
declare const __UITRAINER_UPDATE_FEED_URL__: string

export function buildTimeUpdateFeedUrl(): string {
  try {
    return typeof __UITRAINER_UPDATE_FEED_URL__ !== 'undefined' ? String(__UITRAINER_UPDATE_FEED_URL__).trim() : ''
  } catch {
    return ''
  }
}

/** Проверяет, что URL фида — HTTPS, и возвращает нормализованную строку без хвостового «/». */
export function normalizeHttpsUpdateFeedUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new UpdateFeedConfigError(
      'Не задан URL фида обновлений. Укажите переменную UITRAINER_UPDATE_URL при сборке студии (HTTPS).',
    )
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new UpdateFeedConfigError(`Некорректный URL фида обновлений: ${trimmed}`)
  }
  if (parsed.protocol !== 'https:') {
    throw new UpdateFeedConfigError(
      `Фид обновлений разрешён только по HTTPS. Получено: ${parsed.protocol.replace(':', '')}://…`,
    )
  }
  return parsed.href.replace(/\/+$/, '')
}

export async function readFeedUrlFromAppUpdateYml(resourcesPath: string): Promise<string | null> {
  const file = path.join(resourcesPath, 'app-update.yml')
  if (!existsSync(file)) return null
  const text = await readFile(file, 'utf8')
  const match = text.match(/^url:\s*['"]?(\S+?)['"]?\s*$/m)
  return match?.[1]?.trim() ?? null
}

export async function resolveUpdateFeedUrl(options: {
  buildTimeUrl?: string
  resourcesPath?: string | null
  isPackaged: boolean
}): Promise<string> {
  const baked = (options.buildTimeUrl ?? buildTimeUpdateFeedUrl()).trim()
  if (baked) return normalizeHttpsUpdateFeedUrl(baked)
  if (options.isPackaged && options.resourcesPath) {
    const fromYml = await readFeedUrlFromAppUpdateYml(options.resourcesPath)
    if (fromYml) return normalizeHttpsUpdateFeedUrl(fromYml)
  }
  throw new UpdateFeedConfigError(
    'Не задан URL фида обновлений. Укажите переменную UITRAINER_UPDATE_URL при сборке студии (HTTPS).',
  )
}