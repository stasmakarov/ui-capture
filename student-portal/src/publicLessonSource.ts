import { migrateLesson, type Lesson, type LessonScreen } from '../../shared/lesson.ts'
import { encodeAssetPath, type LessonSource } from '../../player/src/lessonSource.ts'
import { looksLikeHtml, rewriteHtmlAssetUrls } from '../../player/src/htmlAssets.ts'
import { joinUrl } from './config.ts'
import type { PortalApi } from './api.ts'
import type { PublicLessonPayload } from './types.ts'

/** Источник урока для каталога /free: манифест и подписанные URL без JWT и без попыток. */
export class PublicLessonSource implements LessonSource {
  private payload: PublicLessonPayload | null = null
  private lesson: Lesson | null = null
  private readonly api: PortalApi
  private readonly lessonId: string
  private readonly fetchImpl: typeof fetch

  constructor(
    api: PortalApi,
    lessonId: string,
    fetchImpl: typeof fetch = fetch.bind(globalThis),
  ) {
    this.api = api
    this.lessonId = lessonId
    this.fetchImpl = fetchImpl
  }

  async loadLesson(): Promise<Lesson> {
    if (this.lesson) return this.lesson
    this.payload = await this.api.publicLesson(this.lessonId)
    this.lesson = migrateLesson(this.payload.content)
    return this.lesson
  }

  resolveAssetUrl(relativePath: string): string {
    if (!relativePath) return relativePath
    if (/^(data:|blob:|https?:|\/\/)/i.test(relativePath)) return relativePath
    const payload = this.payload
    if (!payload?.publishedVersionId || !payload.assetToken) {
      throw new Error('Подпись файлов урока ещё не получена')
    }
    const mapped = payload.assets.find((item) => item.path === relativePath.replace(/^\/+/, ''))
    if (mapped?.url) {
      return mapped.url.startsWith('http') ? mapped.url : joinUrl(this.api.apiBaseUrl, mapped.url)
    }
    const path = encodeAssetPath(relativePath)
    const query = payload.assetToken.query
      || `uid=${encodeURIComponent(payload.assetToken.uid)}&exp=${payload.assetToken.exp}&sig=${encodeURIComponent(payload.assetToken.sig)}`
    return joinUrl(
      this.api.apiBaseUrl,
      `/api/v1/public/lesson-versions/${payload.publishedVersionId}/files/${path}?${query}`,
    )
  }

  async loadScreenHtml(screen: LessonScreen): Promise<string | null> {
    await this.loadLesson()
    if (!screen.html) return null
    if (looksLikeHtml(screen.html)) {
      return rewriteHtmlAssetUrls(screen.html, 'screens/index.html', (path) => this.resolveAssetUrl(path))
    }
    const response = await this.fetchImpl(this.resolveAssetUrl(screen.html))
    if (!response.ok) return null
    const html = await response.text()
    return rewriteHtmlAssetUrls(html, screen.html, (path) => this.resolveAssetUrl(path))
  }
}
