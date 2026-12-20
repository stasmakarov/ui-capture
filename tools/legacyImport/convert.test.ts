import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PNG } from 'pngjs'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLesson } from '../../shared/lesson.ts'
import { convertLegacyDump, DRAFT_CLICK_WARNING } from './convert.ts'
import { extractBase64Images, preprocessLegacyHtml } from './htmlPrep.ts'
import type { ScreenRenderer } from './render.ts'
import { uploadConvertedLessons } from './upload.ts'
import { enabledRules, parseValrules } from './valrules.ts'
import { createServer, type IncomingMessage } from 'node:http'

const temps: string[] = []

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

function pngBytes(): Buffer {
  const png = new PNG({ width: 8, height: 8 })
  png.data.fill(255)
  return PNG.sync.write(png)
}

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function mockRenderer(): ScreenRenderer {
  return {
    async render(html: string) {
      const controls = [...html.matchAll(/<(input|select|textarea|button)([^>]*\bname\s*=\s*["']([^"']+)["'][^>]*)>/gi)].map((match, index) => {
        const tagName = match[1]!.toLowerCase()
        const attrs = match[2] ?? ''
        const name = match[3]!
        const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? ''
        const kind = tagName === 'select' ? 'select' as const
          : type === 'checkbox' || type === 'radio' ? 'clickable' as const
            : tagName === 'button' || type === 'submit' ? 'button' as const
              : 'input' as const
        return {
          name,
          tagName,
          inputType: type,
          label: name,
          selector: `[name="${name}"]`,
          kind,
          box: { x: 10, y: 20 + index * 30, width: 120, height: 24 },
          ...(tagName === 'select' ? { options: [{ value: '44', text: '44-ФЗ' }, { value: '223', text: '223-ФЗ' }] } : {}),
        }
      })
      const buttons = [...html.matchAll(/<(button|a)([^>]*)>([\s\S]*?)<\/\1>/gi)].map((match, index) => ({
        label: match[3]!.replace(/<[^>]+>/g, '').trim(),
        selector: `button:nth-of-type(${index + 1})`,
        kind: 'button' as const,
        box: { x: 40, y: 200, width: 90, height: 28 },
      }))
      return {
        screenshot: pngBytes(),
        html,
        controls,
        buttons,
        warnings: [],
      }
    },
    async close() {},
  }
}

function dumpSql(): string {
  const formHtml = `<!DOCTYPE html><html><head><link rel="stylesheet" href="/css/app.css"></head><body>
    <div class="train-errors">секретная ошибка</div>
    <a href="{{ $page_exit_url }}">Выход</a>
    <img src="data:image/png;base64,${PIXEL}">
    <label>Закон</label>
    <select name="law"><option value="44">44-ФЗ</option><option value="223">223-ФЗ</option></select>
    <input name="query" type="text">
    <input name="agree" type="checkbox">
    <input name="skip" type="text">
    <button type="submit">Далее</button>
  </body></html>`
  const leafHtml = `<!DOCTYPE html><html><body>
    <p>Прочитайте текст</p>
    <button>Продолжить</button>
  </body></html>`
  const formJson = JSON.stringify({
    valrules: {
      law: { select: { enabled: true, value: '44', message: 'Выберите закон', weight: 2 } },
      query: { required: { enabled: true, value: 'извещение', message: 'Введите номер', weight: 1 } },
      agree: { checked: { enabled: true, value: 'true', message: 'Отметьте согласие' } },
      skip: { required: { enabled: false, value: 'нет', message: 'скрыто' } },
    },
  })
  const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, '\\\'')
  return `
USE \`eis\`;
CREATE TABLE \`quizzes\` (
  \`id\` int NOT NULL,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`study_info\` text,
  \`scenario_id\` int
);
INSERT INTO \`quizzes\` VALUES (5,'Найти извещение','Описание упражнения','Как искать',10);
CREATE TABLE \`steps\` (
  \`id\` int NOT NULL,
  \`html\` longtext,
  \`json\` longtext,
  \`template_id\` int
);
INSERT INTO \`steps\` VALUES (100,'${escape(formHtml)}','${escape(formJson)}',1);
INSERT INTO \`steps\` VALUES (101,'${escape(leafHtml)}','{"valrules":{}}',1);
CREATE TABLE \`quiz_step\` (
  \`id\` int NOT NULL,
  \`quiz_id\` int NOT NULL,
  \`step_id\` int NOT NULL,
  \`order\` int NOT NULL,
  \`enabled\` tinyint NOT NULL
);
INSERT INTO \`quiz_step\` VALUES (1,5,100,1,1),(2,5,101,2,1),(3,5,102,3,0);
CREATE TABLE \`courses\` (
  \`id\` int NOT NULL,
  \`name\` varchar(255) NOT NULL,
  \`description\` text,
  \`is_auth_needed\` tinyint
);
INSERT INTO \`courses\` VALUES (3,'Курс ЕИС','О курсе',0);
CREATE TABLE \`course_quiz\` (
  \`id\` int NOT NULL,
  \`course_id\` int NOT NULL,
  \`quiz_id\` int NOT NULL,
  \`order\` int NOT NULL,
  \`date_from\` datetime,
  \`date_to\` datetime
);
INSERT INTO \`course_quiz\` VALUES (1,3,5,1,NULL,NULL);
CREATE TABLE \`users\` (\`id\` int, \`email\` varchar(255));
INSERT INTO \`users\` VALUES (1,'should-not-leak@example.test');
`
}

describe('preprocess and valrules', () => {
  it('заменяет плейсхолдер выхода и выносит base64 в assets', async () => {
    const html = preprocessLegacyHtml(`<html><head></head><body><a href="{{ $page_exit_url }}">x</a><div class="train-errors">e</div></body></html>`)
    expect(html).toContain('href="#"')
    expect(html).toContain('.train-errors')
    const dir = await tempDir('legacy-assets-')
    const extracted = await extractBase64Images(`<img src="data:image/png;base64,${PIXEL}">`, dir)
    expect(extracted.html).toMatch(/\.\.\/assets\/[a-f0-9]{64}\.png/)
    expect(extracted.assets).toHaveLength(1)
    expect(extracted.html).not.toContain('data:image/png;base64')
  })

  it('читает map valrules и отбрасывает disabled', () => {
    const parsed = parseValrules(JSON.stringify({
      valrules: {
        law: { select: { enabled: true, value: '44', message: 'hint', weight: 3 } },
        skip: { required: { enabled: false, value: 'x', message: 'no' } },
      },
    }))
    expect(enabledRules(parsed.rules).map((rule) => rule.field)).toEqual(['law'])
    expect(enabledRules(parsed.rules)[0]?.weight).toBe(3)
  })
})

describe('convertLegacyDump', () => {
  it('собирает урок из дампа: правила, листалка, метаданные и отчёт', async () => {
    const root = await tempDir('legacy-convert-')
    const dump = path.join(root, 'dump.sql')
    const www = path.join(root, 'public')
    const out = path.join(root, 'out')
    await writeFile(dump, dumpSql())
    await mkdir(path.join(www, 'css'), { recursive: true })
    await writeFile(path.join(www, 'css', 'app.css'), 'body{background:#fff}')

    const report = await convertLegacyDump({
      dump,
      wwwRoot: www,
      outDir: out,
      rendererFactory: async () => mockRenderer(),
    })

    expect(report.exercises).toBe(1)
    expect(report.screens).toBe(2)
    expect(report.ruleSteps).toBe(3)
    expect(report.draftClickSteps).toBe(1)
    expect(report.warnings.some((item) => item.includes(DRAFT_CLICK_WARNING))).toBe(true)

    const lesson = parseLesson(JSON.parse(await readFile(path.join(out, 'legacy-eis-q5', 'lesson.json'), 'utf8')))
    expect(lesson.meta.generator).toBe('legacy-import@1')
    expect(lesson.meta.containsSensitiveData).toBe(true)
    expect(lesson.meta.legacy).toEqual({ site: 'eis', db: 'eis', quizId: 5, scenarioId: 10 })
    expect(lesson.anonymization?.status).toBe('pending')
    expect(lesson.description).toContain('Описание упражнения')
    expect(lesson.screens).toHaveLength(2)
    expect(lesson.steps.map((step) => step.action)).toEqual(['select', 'input', 'click', 'click'])
    expect(lesson.steps[0]?.expectedValue).toBe('44')
    expect(lesson.steps[0]?.expectedText).toBe('44-ФЗ')
    expect(lesson.steps[0]?.weight).toBe(2)
    expect(lesson.steps[0]?.instruction).toMatch(/^Выберите/)
    expect(lesson.steps[1]?.instruction).toMatch(/^Введите/)
    expect(lesson.steps[2]?.instruction).toMatch(/^Отметьте/)
    expect(lesson.steps[2]?.expectedChecked).toBe(true)
    expect(lesson.steps[3]?.nextScreenId).toBeNull()
    expect(lesson.steps[2]?.nextScreenId).toBe('s2')
    expect(lesson.steps.some((step) => step.expectedValue === 'нет')).toBe(false)

    const screenHtml = await readFile(path.join(out, 'legacy-eis-q5', 'screens', 's1.html'), 'utf8')
    expect(screenHtml).not.toContain('data:image/png;base64')
    expect(screenHtml).toContain('../assets/')
    const screenshot = await readFile(path.join(out, 'legacy-eis-q5', 'original', 's1.png'))
    expect(screenshot.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)

    const courses = JSON.parse(await readFile(path.join(out, 'courses.json'), 'utf8')) as { courses: Array<{ lessonIds: string[]; code: string }> }
    expect(courses.courses[0]?.lessonIds).toEqual(['legacy-eis-q5'])
    expect(JSON.stringify(report)).not.toContain('should-not-leak@example.test')
  })

  it('умеет dry-run загрузки без обращения к платформе', async () => {
    const root = await tempDir('legacy-upload-')
    const dump = path.join(root, 'dump.sql')
    const www = path.join(root, 'public')
    const out = path.join(root, 'out')
    await writeFile(dump, dumpSql())
    await mkdir(www, { recursive: true })
    await convertLegacyDump({
      dump,
      wwwRoot: www,
      outDir: out,
      rendererFactory: async () => mockRenderer(),
    })
    const uploaded = await uploadConvertedLessons({
      inDir: out,
      platformUrl: 'http://127.0.0.1:9',
      token: 'uicst_test',
      dryRun: true,
    })
    expect(uploaded.dryRun).toBe(true)
    expect(uploaded.lessons[0]?.status).toBe('DRAFT')
    expect(uploaded.errors).toEqual([])
  })

  it('создаёт курс и загружает черновик через Studio/Course API', async () => {
    const root = await tempDir('legacy-upload-api-')
    const dump = path.join(root, 'dump.sql')
    const www = path.join(root, 'public')
    const out = path.join(root, 'out')
    await writeFile(dump, dumpSql())
    await mkdir(www, { recursive: true })
    await convertLegacyDump({
      dump,
      wwwRoot: www,
      outDir: out,
      rendererFactory: async () => mockRenderer(),
    })

    const seen: Array<{ url: string; method: string; headers: IncomingMessage['headers'] }> = []
    const server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        seen.push({ url: request.url ?? '', method: request.method ?? '', headers: request.headers })
        response.setHeader('Content-Type', 'application/json')
        if (request.headers.authorization !== 'Bearer uicst_test') {
          response.statusCode = 401
          response.end(JSON.stringify({ error: 'Нужен токен' }))
          return
        }
        if (request.url === '/api/studio/courses' && request.method === 'GET') {
          response.end(JSON.stringify([]))
          return
        }
        if (request.url === '/api/courses' && request.method === 'POST') {
          response.statusCode = 201
          response.end(JSON.stringify({ id: 'course-1', title: 'Курс ЕИС', code: 'legacy-eis-c3', containsSensitiveData: true }))
          return
        }
        if (request.url === '/api/lessons/import' && request.method === 'POST') {
          response.statusCode = 201
          response.end(JSON.stringify({
            lessonId: 'plat-1',
            externalId: 'legacy-eis-q5',
            title: 'Найти извещение',
            status: 'DRAFT',
            versionId: 'v1',
            versionNo: 1,
            newLesson: true,
            url: '/lessons/plat-1',
          }))
          return
        }
        response.statusCode = 404
        response.end(JSON.stringify({ error: 'нет' }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    try {
      const uploaded = await uploadConvertedLessons({
        inDir: out,
        platformUrl: `http://127.0.0.1:${port}`,
        token: 'uicst_test',
      })
      expect(uploaded.errors).toEqual([])
      expect(uploaded.courses[0]).toMatchObject({ id: 'course-1', created: true })
      expect(uploaded.lessons[0]).toMatchObject({ platformLessonId: 'plat-1', status: 'DRAFT' })
      expect(seen.some((item) => item.url === '/api/courses' && item.headers.authorization === 'Bearer uicst_test')).toBe(true)
      expect(seen.some((item) => item.url === '/api/lessons/import' && item.headers['x-course-id'] === 'course-1')).toBe(true)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
