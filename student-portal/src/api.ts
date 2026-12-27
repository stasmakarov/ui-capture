import { flushPendingQueues } from '../../player/src/attemptReporter.ts'
import type { AuthClient } from './auth.ts'
import { getAuth } from './auth.ts'
import { joinUrl, resolveApiBaseUrl } from './config.ts'
import type {
  CourseDetail,
  CourseSummary,
  Me,
  ProgressSummary,
  InviteJoinResult,
  InvitePreview,
  PublicCourseDetail,
  PublicCourseSummary,
  PublicLessonPayload,
} from './types.ts'

export type PortalApiOptions = {
  apiBaseUrl?: string
  auth?: AuthClient
  fetchImpl?: typeof fetch
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export class PortalApi {
  readonly apiBaseUrl: string
  private readonly auth: AuthClient
  private readonly fetchImpl: typeof fetch

  constructor(options: PortalApiOptions = {}) {
    this.apiBaseUrl = options.apiBaseUrl ?? resolveApiBaseUrl()
    this.auth = options.auth ?? getAuth()
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis)
  }

  me(): Promise<Me> {
    return this.getJson<Me>('/api/v1/me')
  }

  courses(): Promise<CourseSummary[]> {
    return this.getJson<CourseSummary[]>('/api/v1/me/courses')
  }

  course(courseId: string, groupId?: string | null): Promise<CourseDetail> {
    const path = `/api/v1/me/courses/${encodeURIComponent(courseId)}`
    if (!groupId) return this.getJson<CourseDetail>(path)
    const query = new URLSearchParams({ groupId })
    return this.getJson<CourseDetail>(`${path}?${query}`)
  }

  selfEnroll(courseId: string): Promise<{ courseId: string; created: boolean }> {
    return this.postJson<{ courseId: string; created: boolean }>(
      `/api/v1/me/self-enrollments/${encodeURIComponent(courseId)}`,
      {},
    )
  }

  register(body: {
    firstName: string
    lastName: string
    email: string
    phone?: string
    password: string
    courseId?: string
    inviteCode?: string
  }): Promise<{
    id: string
    username: string
    email: string
    enrolled: boolean
    courseId?: string
    inviteCode?: string
    groupId?: string
    groupName?: string
    groupJoined?: boolean
  }> {
    return this.postPublicJson('/api/v1/public/register', body)
  }

  publicInvite(code: string): Promise<InvitePreview> {
    return this.getPublicJson<InvitePreview>(`/api/v1/public/invites/${encodeURIComponent(code)}`)
  }

  joinInvite(code: string): Promise<InviteJoinResult> {
    return this.postJson<InviteJoinResult>(`/api/v1/me/invites/${encodeURIComponent(code)}/join`, {})
  }

  progress(): Promise<ProgressSummary> {
    return this.getJson<ProgressSummary>('/api/v1/me/progress')
  }

  async syncPendingAttempts(): Promise<void> {
    await flushPendingQueues(this.apiBaseUrl, () => this.auth.getAccessToken(), {
      fetchImpl: this.fetchImpl,
    })
  }

  publicCourses(): Promise<PublicCourseSummary[]> {
    return this.getPublicJson<PublicCourseSummary[]>('/api/v1/public/courses')
  }

  publicCourse(courseId: string): Promise<PublicCourseDetail> {
    return this.getPublicJson<PublicCourseDetail>(`/api/v1/public/courses/${encodeURIComponent(courseId)}`)
  }

  publicLesson(lessonId: string): Promise<PublicLessonPayload> {
    return this.getPublicJson<PublicLessonPayload>(`/api/v1/public/lessons/${encodeURIComponent(lessonId)}`)
  }

  materialUrl(path: string): string {
    return joinUrl(this.apiBaseUrl, path)
  }

  async downloadMaterial(path: string, authenticated: boolean): Promise<Blob> {
    const url = this.materialUrl(path)
    if (!authenticated) {
      const response = await this.fetchImpl(url)
      if (!response.ok) throw await readApiError(response)
      return await response.blob()
    }
    const response = await this.request(path)
    if (!response.ok) throw await readApiError(response)
    return await response.blob()
  }

  private async getJson<T>(path: string): Promise<T> {
    const response = await this.request(path)
    if (!response.ok) throw await readApiError(response)
    return await response.json() as T
  }

  private async getPublicJson<T>(path: string): Promise<T> {
    const response = await this.fetchImpl(joinUrl(this.apiBaseUrl, path))
    if (!response.ok) throw await readApiError(response)
    return await response.json() as T
  }

  private async postPublicJson<T>(path: string, body: unknown): Promise<T> {
    const response = await this.fetchImpl(joinUrl(this.apiBaseUrl, path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw await readApiError(response)
    return await response.json() as T
  }

  private async postJson<T>(path: string, body: unknown, retried = false): Promise<T> {
    const token = await this.auth.getAccessToken()
    const response = await this.fetchImpl(joinUrl(this.apiBaseUrl, path), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (response.status === 401 && !retried) {
      await this.auth.refresh()
      return this.postJson(path, body, true)
    }
    if (!response.ok) throw await readApiError(response)
    return await response.json() as T
  }

  private async request(path: string, retried = false): Promise<Response> {
    const token = await this.auth.getAccessToken()
    const response = await this.fetchImpl(joinUrl(this.apiBaseUrl, path), {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (response.status === 401 && !retried) {
      await this.auth.refresh()
      return this.request(path, true)
    }
    return response
  }
}

let defaultApi: PortalApi | null = null

export function getApi(): PortalApi {
  if (!defaultApi) defaultApi = new PortalApi()
  return defaultApi
}

export function resetApiForTests(): void {
  defaultApi = null
}

async function readApiError(response: Response): Promise<ApiError> {
  let message = 'Не удалось загрузить данные'
  try {
    const body = await response.json() as { error?: string }
    if (body?.error) message = body.error
  } catch {
    // keep default
  }
  return new ApiError(response.status, message)
}
