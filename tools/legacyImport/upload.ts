import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { parseLesson } from '../../shared/lesson.ts'
import { exportLessonPackage } from '../package/lessonPackage.ts'
import type { CoursesExport } from './convert.ts'

export type UploadOptions = {
  inDir: string
  platformUrl: string
  token: string
  dryRun?: boolean
  fetchImpl?: typeof fetch
}

export type UploadCourseResult = {
  code: string
  title: string
  id: string | null
  created: boolean
  error?: string
}

export type UploadLessonResult = {
  lessonId: string
  title: string
  courseCode: string | null
  platformLessonId: string | null
  status: string | null
  error?: string
}

export type UploadReport = {
  dryRun: boolean
  courses: UploadCourseResult[]
  lessons: UploadLessonResult[]
  errors: string[]
}

type PlatformCourse = {
  id: string
  title: string
  code: string | null
  description: string | null
  containsSensitiveData: boolean | null
}

function normalizeUrl(value: string): string {
  const parsed = new URL(value)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('platform-url должен быть http или https')
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`
}

async function readError(response: Response): Promise<string> {
  const text = await response.text()
  try {
    const parsed = JSON.parse(text) as { error?: string }
    if (parsed.error) return parsed.error
  } catch {
    /* не JSON */
  }
  return text.slice(0, 300) || `HTTP ${response.status}`
}

async function listCourses(base: string, token: string, fetchImpl: typeof fetch): Promise<PlatformCourse[]> {
  const response = await fetchImpl(`${base}/api/studio/courses`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!response.ok) throw new Error(`Не удалось получить список курсов: ${await readError(response)}`)
  const payload = await response.json() as unknown
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { courses?: unknown }).courses)
      ? (payload as { courses: unknown[] }).courses
      : null
  if (!rows) throw new Error('Платформа вернула список курсов в неожиданном формате')
  return rows.map((row) => {
    const item = row as Record<string, unknown>
    return {
      id: String(item.id ?? ''),
      title: String(item.title ?? ''),
      code: typeof item.code === 'string' ? item.code : null,
      description: typeof item.description === 'string' ? item.description : null,
      containsSensitiveData: item.containsSensitiveData === true || item.containsSensitiveData === false
        ? item.containsSensitiveData
        : null,
    }
  })
}

async function createCourse(
  base: string,
  token: string,
  course: CoursesExport['courses'][number],
  fetchImpl: typeof fetch,
): Promise<PlatformCourse> {
  const response = await fetchImpl(`${base}/api/courses`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: course.title,
      code: course.code,
      description: course.description,
      containsSensitiveData: true,
    }),
  })
  if (!response.ok) throw new Error(`Не удалось создать курс «${course.title}»: ${await readError(response)}`)
  const payload = await response.json() as Record<string, unknown>
  return {
    id: String(payload.id ?? ''),
    title: String(payload.title ?? course.title),
    code: typeof payload.code === 'string' ? payload.code : course.code,
    description: typeof payload.description === 'string' ? payload.description : course.description,
    containsSensitiveData: true,
  }
}

async function lessonDirs(inDir: string): Promise<string[]> {
  const entries = await readdir(inDir, { withFileTypes: true })
  const dirs: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const lessonJson = path.join(inDir, entry.name, 'lesson.json')
    try {
      if ((await stat(lessonJson)).isFile()) dirs.push(path.join(inDir, entry.name))
    } catch {
      /* не урок */
    }
  }
  return dirs.sort()
}

export async function uploadConvertedLessons(options: UploadOptions): Promise<UploadReport> {
  const fetchImpl = options.fetchImpl ?? fetch
  const base = normalizeUrl(options.platformUrl)
  const dryRun = options.dryRun === true
  const errors: string[] = []
  const courseResults: UploadCourseResult[] = []
  const lessonResults: UploadLessonResult[] = []

  let coursesExport: CoursesExport = { courses: [] }
  try {
    coursesExport = JSON.parse(await readFile(path.join(options.inDir, 'courses.json'), 'utf8')) as CoursesExport
  } catch {
    errors.push('В каталоге нет courses.json — курсы не будут созданы, уроки загрузятся без привязки')
  }

  const dirs = await lessonDirs(options.inDir)
  const lessonCourse = new Map<string, string>()
  for (const course of coursesExport.courses) {
    for (const lessonId of course.lessonIds) {
      if (!lessonCourse.has(lessonId)) lessonCourse.set(lessonId, course.code)
    }
  }

  const existingByCode = new Map<string, PlatformCourse>()
  if (!dryRun) {
    try {
      for (const course of await listCourses(base, options.token, fetchImpl)) {
        if (course.code) existingByCode.set(course.code, course)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(message)
      return { dryRun, courses: courseResults, lessons: lessonResults, errors }
    }
  }

  const resolvedCourseId = new Map<string, string>()
  for (const course of coursesExport.courses) {
    if (dryRun) {
      courseResults.push({ code: course.code, title: course.title, id: null, created: false })
      continue
    }
    const existing = existingByCode.get(course.code)
      ?? [...existingByCode.values()].find((item) => item.title === course.title)
    if (existing) {
      resolvedCourseId.set(course.code, existing.id)
      courseResults.push({ code: course.code, title: course.title, id: existing.id, created: false })
      continue
    }
    try {
      const created = await createCourse(base, options.token, course, fetchImpl)
      existingByCode.set(course.code, created)
      resolvedCourseId.set(course.code, created.id)
      courseResults.push({ code: course.code, title: course.title, id: created.id, created: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(message)
      courseResults.push({ code: course.code, title: course.title, id: null, created: false, error: message })
    }
  }

  for (const dir of dirs) {
    const raw = JSON.parse(await readFile(path.join(dir, 'lesson.json'), 'utf8')) as unknown
    const lesson = parseLesson(raw)
    const courseCode = lessonCourse.get(lesson.id) ?? null
    if (dryRun) {
      lessonResults.push({
        lessonId: lesson.id,
        title: lesson.title,
        courseCode,
        platformLessonId: null,
        status: 'DRAFT',
      })
      continue
    }
    try {
      const bytes = await exportLessonPackage(dir)
      const headers: Record<string, string> = {
        Authorization: `Bearer ${options.token}`,
        'Content-Type': 'application/zip',
        'X-Studio-Version': '0.7.0',
      }
      const courseId = courseCode ? resolvedCourseId.get(courseCode) : undefined
      if (courseId) headers['X-Course-Id'] = courseId
      const response = await fetchImpl(`${base}/api/lessons/import`, {
        method: 'POST',
        headers,
        body: Buffer.from(bytes),
      })
      if (!response.ok) {
        throw new Error(`Платформа отклонила пакет ${lesson.id} (${response.status}): ${await readError(response)}`)
      }
      const payload = await response.json() as { lessonId?: string; status?: string; title?: string }
      const status = payload.status ?? 'DRAFT'
      if (status !== 'DRAFT' && status !== 'draft') {
        errors.push(`Урок ${lesson.id} вернулся со статусом ${status}, ожидался черновик`)
      }
      lessonResults.push({
        lessonId: lesson.id,
        title: payload.title ?? lesson.title,
        courseCode,
        platformLessonId: payload.lessonId ?? null,
        status,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(message)
      lessonResults.push({
        lessonId: lesson.id,
        title: lesson.title,
        courseCode,
        platformLessonId: null,
        status: null,
        error: message,
      })
    }
  }

  return { dryRun, courses: courseResults, lessons: lessonResults, errors }
}
