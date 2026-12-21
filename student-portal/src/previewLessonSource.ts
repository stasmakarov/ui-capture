import { migrateLesson, type Lesson, type LessonScreen } from '../../shared/lesson.ts'
import { encodeAssetPath, type LessonSource } from '../../player/src/lessonSource.ts'
import { looksLikeHtml, rewriteHtmlAssetUrls } from '../../player/src/htmlAssets.ts'
import { joinUrl } from './config.ts'

export type PreviewVersion = {
  id: string
  versionNo: number
  status?: string
  publishedFlag?: boolean
  createdAt?: string | null
}

export type PreviewMetadata = {
  lessonId: string
  title: string
  status: string
  statusLabel: string
  currentVersionId: string | null
  publishedVersionId: string | null
  initialVersionId: string
  expiresAt: string
  versions: PreviewVersion[]
}

export class PreviewLessonSource implements LessonSource {
  private lesson: Lesson | null = null
  private readonly apiBaseUrl: string
  private readonly token: string
  private readonly versionId: string
  private readonly fetchImpl: typeof fetch

  constructor(
    apiBaseUrl: string,
    token: string,
    versionId: string,
    fetchImpl: typeof fetch = fetch.bind(globalThis),
  ) {
    this.apiBaseUrl = apiBaseUrl
    this.token = token
    this.versionId = versionId
    this.fetchImpl = fetchImpl
  }

  async loadLesson(): Promise<Lesson> {
    if (this.lesson) return this.lesson
    const response = await this.fetchImpl(this.contentUrl())
    if (!response.ok) throw new Error(await readPreviewError(response, 'Не удалось загрузить урок'))
    this.lesson = migrateLesson(await response.json())
    return this.lesson
  }

  resolveAssetUrl(relativePath: string): string {
    if (!relativePath) return relativePath
    if (/^(data:|blob:|https?:|\/\/)/i.test(relativePath)) return relativePath
    return joinUrl(
      this.apiBaseUrl,
      `/api/preview/${encodeURIComponent(this.token)}/versions/${encodeURIComponent(this.versionId)}/files/${encodeAssetPath(relativePath)}`,
    )
  }

  async loadScreenHtml(screen: LessonScreen): Promise<string | null> {
    if (!screen.html) return null
    if (looksLikeHtml(screen.html)) {
      return rewriteHtmlAssetUrls(screen.html, 'screens/index.html', (path) => this.resolveAssetUrl(path))
    }
    const response = await this.fetchImpl(this.resolveAssetUrl(screen.html))
    if (!response.ok) return null
    const html = await response.text()
    return rewriteHtmlAssetUrls(html, screen.html, (path) => this.resolveAssetUrl(path))
  }

  private contentUrl(): string {
    return joinUrl(
      this.apiBaseUrl,
      `/api/preview/${encodeURIComponent(this.token)}/versions/${encodeURIComponent(this.versionId)}/content`,
    )
  }
}

export async function loadPreviewMetadata(
  apiBaseUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch.bind(globalThis),
): Promise<PreviewMetadata> {
  const response = await fetchImpl(joinUrl(apiBaseUrl, `/api/preview/${encodeURIComponent(token)}`))
  if (!response.ok) throw new Error(await readPreviewError(response, 'Не удалось открыть превью'))
  return await response.json() as PreviewMetadata
}

async function readPreviewError(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { error?: string }
    if (body?.error) return body.error
  } catch {
    // keep fallback
  }
  return fallback
}
