import { createHash } from 'node:crypto'
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  LESSON_SCHEMA_VERSION,
  type Box,
  type Hotspot,
  type Lesson,
  type LessonScreen,
  type LessonStep,
} from '../../shared/lesson.ts'
import { extractBase64Images, markHotspots, preprocessLegacyHtml, stripActiveContent } from './htmlPrep.ts'
import { localizeWwwAssets } from './localize.ts'
import {
  parseDumpFile,
  sqlNumber,
  sqlString,
  sqlTruthy,
  type LegacyDatabase,
  type SqlRow,
} from './parseDump.ts'
import {
  createPlaywrightRenderer,
  LEGACY_VIEWPORT,
  writeScreenshot,
  type RenderedButton,
  type RenderedControl,
  type ScreenRenderer,
} from './render.ts'
import {
  actionForRule,
  enabledRules,
  instructionForRule,
  parseValrules,
  type LegacyValRule,
} from './valrules.ts'

export const LEGACY_GENERATOR = 'legacy-import@1'
export const DRAFT_CLICK_WARNING = 'Шаг без проверочного правила: проверьте целевой клик в студии'

export type ConvertOptions = {
  dump: string
  wwwRoot: string
  outDir: string
  db?: string
  quiz?: string | number
  rendererFactory?: (wwwRoot: string) => Promise<ScreenRenderer>
}

export type ConvertedLessonInfo = {
  id: string
  title: string
  db: string
  site: string
  quizId: number | string
  courseIds: Array<number | string>
  screens: number
  ruleSteps: number
  draftClickSteps: number
  warnings: string[]
  bytes: number
}

export type CoursesExport = {
  courses: Array<{
    site: string
    db: string
    legacyId: number | string
    title: string
    description: string
    code: string
    containsSensitiveData: true
    lessonIds: string[]
    quizIds: Array<number | string>
  }>
}

export type ImportReport = {
  generatedAt: string
  generator: string
  exercises: number
  screens: number
  ruleSteps: number
  draftClickSteps: number
  warnings: string[]
  outputBytes: number
  lessons: ConvertedLessonInfo[]
}

const NEXT_BUTTON_RE = /далее|продолжить|сохранить|отправить|войти|next|submit|continue|ok|готово/i

function siteFromDb(db: string): string {
  const lower = db.toLowerCase()
  if (lower.includes('eruz')) return 'eruz'
  if (lower.includes('roseltorg') || lower.includes('eltorg') || lower === 'eb' || lower.includes('roseltorg')) return 'roseltorg'
  if (lower.includes('eis') || lower.includes('zakupki')) return 'eis'
  return lower.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'legacy'
}

function sourceSiteFor(site: string): string {
  if (site === 'eis') return 'https://zakupki.gov.ru'
  if (site === 'eruz') return 'https://eruz.zakupki.gov.ru'
  if (site === 'roseltorg') return 'https://www.roseltorg.ru'
  return site
}

function lessonIdFor(site: string, quizId: number | string): string {
  const raw = `legacy-${site}-q${quizId}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
  if (/^[a-z0-9-]{2,48}$/.test(raw)) return raw
  return `legacy-${createHash('sha1').update(`${site}:${quizId}`).digest('hex').slice(0, 10)}`
}

function courseCodeFor(site: string, courseId: number | string): string {
  return `legacy-${site}-c${courseId}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48)
}

function hotspotIdFor(selector: string): string {
  let hash = 2166136261
  for (let i = 0; i < selector.length; i += 1) {
    hash ^= selector.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `h${(hash >>> 0).toString(16)}`
}

function centerBox(): Box {
  return {
    x: Math.round(LEGACY_VIEWPORT.width / 2 - 40),
    y: Math.round(LEGACY_VIEWPORT.height / 2 - 16),
    width: 80,
    height: 32,
  }
}

function quizKey(row: SqlRow): string {
  return String(sqlNumber(row, 'id') ?? sqlString(row, 'id'))
}

function rowId(row: SqlRow): number | string {
  return sqlNumber(row, 'id') ?? sqlString(row, 'id')
}

function descriptionOf(quiz: SqlRow): string {
  const description = sqlString(quiz, 'description').trim()
  const study = sqlString(quiz, 'study_info').trim()
  if (description && study && description !== study) return `${description}\n\n${study}`
  return description || study
}

async function dirSize(dir: string): Promise<number> {
  let total = 0
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += await dirSize(full)
    else if (entry.isFile()) total += (await stat(full)).size
  }
  return total
}

function findControl(controls: RenderedControl[], field: string, index: number): RenderedControl | undefined {
  return controls.find((item) => item.name === field) ?? controls[index]
}

function pickNextButton(buttons: RenderedButton[]): RenderedButton | undefined {
  const scored = buttons
    .filter((button) => button.box.width > 0 && button.box.height > 0)
    .map((button) => {
      let score = 0
      if (NEXT_BUTTON_RE.test(button.label)) score += 5
      if (button.kind === 'button') score += 2
      if (button.selector.includes('submit')) score += 2
      return { button, score }
    })
    .sort((a, b) => b.score - a.score)
  return scored[0]?.score ? scored[0].button : scored[0]?.button
}

function hotspotFromControl(control: RenderedControl): Hotspot {
  const hotspot: Hotspot = {
    id: hotspotIdFor(control.selector),
    kind: control.kind,
    label: control.label,
    selector: control.selector,
    box: control.box,
  }
  if (control.inputType) hotspot.inputType = control.inputType
  if (control.options) hotspot.options = control.options
  return hotspot
}

function expectedTextForSelect(control: RenderedControl | undefined, value: string): string | undefined {
  if (!control?.options) return undefined
  const match = control.options.find((option) => option.value === value || option.text === value)
  return match?.text
}

type ScreenBuild = {
  screen: LessonScreen
  html: string
  rules: LegacyValRule[]
  controls: RenderedControl[]
  buttons: RenderedButton[]
  warnings: string[]
}

async function convertScreen(options: {
  screenId: string
  title: string
  html: string
  json: string
  wwwRoot: string
  lessonDir: string
  renderer: ScreenRenderer
}): Promise<ScreenBuild> {
  const warnings: string[] = []
  const assetsDir = path.join(options.lessonDir, 'assets')
  const screensDir = path.join(options.lessonDir, 'screens')
  const originalDir = path.join(options.lessonDir, 'original')
  await mkdir(screensDir, { recursive: true })
  await mkdir(originalDir, { recursive: true })
  await mkdir(assetsDir, { recursive: true })

  const preprocessed = preprocessLegacyHtml(options.html)
  const extracted = await extractBase64Images(preprocessed, assetsDir)
  const rendered = await options.renderer.render(extracted.html)
  warnings.push(...rendered.warnings.map((item) => `${options.screenId}: ${item}`))

  await writeScreenshot(path.join(originalDir, `${options.screenId}.png`), rendered.screenshot)

  let frozen = stripActiveContent(rendered.html || extracted.html)
  const localized = await localizeWwwAssets({
    html: frozen,
    wwwRoot: options.wwwRoot,
    assetsDir,
  })
  frozen = localized.html
  if (localized.missing.length) {
    warnings.push(`${options.screenId}: не найдены статические файлы (${localized.missing.length})`)
  }
  const again = await extractBase64Images(frozen, assetsDir)
  frozen = again.html

  const parsed = parseValrules(options.json)
  if (parsed.error) warnings.push(`${options.screenId}: не разобран steps.json (${parsed.error})`)
  const rules = enabledRules(parsed.rules)

  const hotspots: Hotspot[] = []
  const seen = new Set<string>()
  for (const control of rendered.controls) {
    const hotspot = hotspotFromControl(control)
    if (seen.has(hotspot.id)) continue
    seen.add(hotspot.id)
    hotspots.push(hotspot)
  }
  for (const button of rendered.buttons) {
    const hotspot: Hotspot = {
      id: hotspotIdFor(button.selector),
      kind: button.kind,
      label: button.label,
      selector: button.selector,
      box: button.box,
    }
    if (seen.has(hotspot.id)) continue
    seen.add(hotspot.id)
    hotspots.push(hotspot)
  }
  if (hotspots.length === 0) {
    hotspots.push({
      id: `hs-${options.screenId}-center`,
      kind: 'clickable',
      label: 'центр экрана',
      selector: '',
      box: centerBox(),
    })
  }

  frozen = markHotspots(frozen, hotspots)
  const htmlRel = `screens/${options.screenId}.html`
  await writeFile(path.join(options.lessonDir, htmlRel), frozen)

  return {
    screen: {
      id: options.screenId,
      title: options.title,
      url: '',
      html: htmlRel,
      screenshot: `original/${options.screenId}.png`,
      hotspots,
      viewport: { ...LEGACY_VIEWPORT },
    },
    html: frozen,
    rules,
    controls: rendered.controls,
    buttons: rendered.buttons,
    warnings,
  }
}

function stepsForScreen(options: {
  screen: LessonScreen
  nextScreenId: string | null
  rules: LegacyValRule[]
  controls: RenderedControl[]
  buttons: RenderedButton[]
  startIndex: number
  warnings: string[]
}): { steps: LessonStep[]; ruleSteps: number; draftClickSteps: number } {
  const steps: LessonStep[] = []
  let ruleSteps = 0
  let draftClickSteps = 0

  const pushStep = (partial: Omit<LessonStep, 'id' | 'index'>) => {
    const index = options.startIndex + steps.length
    steps.push({
      ...partial,
      id: `step-${index + 1}`,
      index,
    })
  }

  if (options.rules.length === 0) {
    const button = pickNextButton(options.buttons)
    let hotspot = button
      ? options.screen.hotspots.find((item) => item.selector === button.selector)
      : undefined
    if (!hotspot) {
      hotspot = options.screen.hotspots.find((item) => item.kind === 'button') ?? options.screen.hotspots[0]
      options.warnings.push(`${options.screen.id}: ${DRAFT_CLICK_WARNING}`)
    } else {
      options.warnings.push(`${options.screen.id}: ${DRAFT_CLICK_WARNING}`)
    }
    pushStep({
      screenId: options.screen.id,
      action: 'click',
      hotspotId: hotspot!.id,
      expectedValue: '',
      confirm: null,
      nextScreenId: options.nextScreenId,
      instruction: `Нажмите «${hotspot!.label || 'Далее'}»`,
      hint: '',
      errorText: '',
    })
    draftClickSteps += 1
    return { steps, ruleSteps, draftClickSteps }
  }

  options.rules.forEach((rule, ruleIndex) => {
    const control = findControl(options.controls, rule.field, ruleIndex)
    let hotspot = control
      ? options.screen.hotspots.find((item) => item.selector === control.selector)
      : options.screen.hotspots.find((item) => item.selector === `[name="${rule.field}"]`)
    if (!hotspot) {
      const fallback = options.screen.hotspots[ruleIndex] ?? options.screen.hotspots[0]
      hotspot = fallback
      options.warnings.push(`${options.screen.id}: поле «${rule.field}» не найдено, использован запасной hotspot`)
    }
    const action = actionForRule(rule, control?.tagName ?? '', control?.inputType ?? '')
    const expectedValue = action === 'click' && rule.kind !== 'checked' ? '' : (rule.value || (rule.kind === 'checked' ? 'true' : ''))
    const expectedText = action === 'select' ? expectedTextForSelect(control, rule.value) : undefined
    const expectedChecked = rule.kind === 'checked'
      ? !['false', '0', 'no'].includes((rule.value || 'true').trim().toLowerCase())
      : undefined
    const isLast = ruleIndex === options.rules.length - 1
    const weight = typeof rule.weight === 'number' && Number.isFinite(rule.weight) && rule.weight >= 0 ? rule.weight : undefined
    pushStep({
      screenId: options.screen.id,
      action,
      hotspotId: hotspot!.id,
      expectedValue,
      ...(expectedText ? { expectedText } : {}),
      ...(expectedChecked !== undefined ? { expectedChecked } : {}),
      confirm: action === 'input' ? 'match' : null,
      nextScreenId: isLast ? options.nextScreenId : options.screen.id,
      instruction: instructionForRule(action, rule, hotspot!.label),
      hint: rule.message,
      errorText: rule.message,
      ...(weight !== undefined ? { weight } : {}),
    })
    ruleSteps += 1
  })

  return { steps, ruleSteps, draftClickSteps }
}

function orderedQuizSteps(db: LegacyDatabase, quizId: string): SqlRow[] {
  return db.quizStep
    .filter((row) => String(sqlNumber(row, 'quiz_id') ?? sqlString(row, 'quiz_id')) === quizId)
    .filter((row) => sqlTruthy(row.enabled ?? 1))
    .sort((a, b) => (sqlNumber(a, 'order') ?? 0) - (sqlNumber(b, 'order') ?? 0))
}

function coursesForQuiz(db: LegacyDatabase, quizId: string): Array<number | string> {
  return db.courseQuiz
    .filter((row) => String(sqlNumber(row, 'quiz_id') ?? sqlString(row, 'quiz_id')) === quizId)
    .sort((a, b) => (sqlNumber(a, 'order') ?? 0) - (sqlNumber(b, 'order') ?? 0))
    .map((row) => sqlNumber(row, 'course_id') ?? sqlString(row, 'course_id'))
}

export async function convertLegacyDump(options: ConvertOptions): Promise<ImportReport> {
  const databases = await parseDumpFile(options.dump, { db: options.db })
  await mkdir(options.outDir, { recursive: true })
  const quizFilter = options.quiz === undefined || options.quiz === '' ? null : String(options.quiz)
  const reportLessons: ConvertedLessonInfo[] = []
  const warnings: string[] = []
  const coursesExport: CoursesExport = { courses: [] }
  const rendererFactory = options.rendererFactory ?? createPlaywrightRenderer

  for (const db of databases.values()) {
    const site = siteFromDb(db.name)
    const renderer = await rendererFactory(options.wwwRoot)
    try {
      const quizzes = db.quizzes.filter((quiz) => !quizFilter || quizKey(quiz) === quizFilter)
      for (const quiz of quizzes) {
        const quizId = rowId(quiz)
        const links = orderedQuizSteps(db, String(quizId))
        if (links.length === 0) {
          warnings.push(`${db.name}/quiz ${quizId}: нет включённых шагов, упражнение пропущено`)
          continue
        }
        const id = lessonIdFor(site, quizId)
        const lessonDir = path.join(options.outDir, id)
        await mkdir(lessonDir, { recursive: true })
        const screens: LessonScreen[] = []
        const built: ScreenBuild[] = []
        const lessonWarnings: string[] = []

        for (let i = 0; i < links.length; i += 1) {
          const link = links[i]!
          const stepId = String(sqlNumber(link, 'step_id') ?? sqlString(link, 'step_id'))
          const stepRow = db.steps.find((row) => String(rowId(row)) === stepId)
          if (!stepRow) {
            lessonWarnings.push(`s${i + 1}: шаг ${stepId} не найден в таблице steps`)
            continue
          }
          const screenId = `s${screens.length + 1}`
          const converted = await convertScreen({
            screenId,
            title: sqlString(quiz, 'name') ? `${sqlString(quiz, 'name')} — экран ${screens.length + 1}` : `Экран ${screens.length + 1}`,
            html: sqlString(stepRow, 'html') || '<!DOCTYPE html><html><body></body></html>',
            json: sqlString(stepRow, 'json'),
            wwwRoot: options.wwwRoot,
            lessonDir,
            renderer,
          })
          screens.push(converted.screen)
          built.push(converted)
          lessonWarnings.push(...converted.warnings)
        }

        if (screens.length === 0) {
          warnings.push(`${db.name}/quiz ${quizId}: экраны не собраны`)
          continue
        }

        const steps: LessonStep[] = []
        let ruleSteps = 0
        let draftClickSteps = 0
        for (let i = 0; i < built.length; i += 1) {
          const item = built[i]!
          const nextScreenId = built[i + 1]?.screen.id ?? null
          const generated = stepsForScreen({
            screen: item.screen,
            nextScreenId,
            rules: item.rules,
            controls: item.controls,
            buttons: item.buttons,
            startIndex: steps.length,
            warnings: lessonWarnings,
          })
          steps.push(...generated.steps)
          ruleSteps += generated.ruleSteps
          draftClickSteps += generated.draftClickSteps
        }

        const scenarioId = sqlNumber(quiz, 'scenario_id') ?? (sqlString(quiz, 'scenario_id') || null)
        const lesson: Lesson = {
          schemaVersion: LESSON_SCHEMA_VERSION,
          id,
          title: sqlString(quiz, 'name') || `Упражнение ${quizId}`,
          description: descriptionOf(quiz),
          sourceSite: sourceSiteFor(site),
          viewport: { ...LEGACY_VIEWPORT },
          screens,
          steps,
          anonymization: { status: 'pending' },
          meta: {
            generatedAt: new Date().toISOString(),
            generator: LEGACY_GENERATOR,
            stepCount: steps.length,
            manuallyEditedSteps: 0,
            autoStepRatio: 1,
            fidelity: screens.map((screen) => ({
              screenId: screen.id,
              chosen: 'freeze',
              rrwebSimilarity: null,
              freezeSimilarity: null,
              chosenSimilarity: 1,
            })),
            warnings: lessonWarnings,
            defaultRenderMode: 'dom',
            containsSensitiveData: true,
            legacy: {
              site,
              db: db.name,
              quizId,
              scenarioId,
            },
          },
        }
        await writeFile(path.join(lessonDir, 'lesson.json'), `${JSON.stringify(lesson, null, 2)}\n`)
        const bytes = await dirSize(lessonDir)
        const courseIds = coursesForQuiz(db, String(quizId))
        reportLessons.push({
          id,
          title: lesson.title,
          db: db.name,
          site,
          quizId,
          courseIds,
          screens: screens.length,
          ruleSteps,
          draftClickSteps,
          warnings: lessonWarnings,
          bytes,
        })
        warnings.push(...lessonWarnings.map((item) => `${id}: ${item}`))

        const attach = (legacyId: number | string, title: string, description: string) => {
          const code = courseCodeFor(site, legacyId)
          let course = coursesExport.courses.find((item) => item.code === code && item.db === db.name)
          if (!course) {
            course = {
              site,
              db: db.name,
              legacyId,
              title,
              description,
              code,
              containsSensitiveData: true,
              lessonIds: [],
              quizIds: [],
            }
            coursesExport.courses.push(course)
          }
          if (!course.lessonIds.includes(id)) course.lessonIds.push(id)
          if (!course.quizIds.includes(quizId)) course.quizIds.push(quizId)
        }

        if (courseIds.length === 0) {
          attach(`uncat-${site}`, `${site}: без курса`, 'Упражнения, не привязанные к курсу в legacy-дампе')
        } else {
          for (const courseId of courseIds) {
            const courseRow = db.courses.find((row) => String(rowId(row)) === String(courseId))
            attach(
              courseId,
              courseRow ? sqlString(courseRow, 'name') || `Курс ${courseId}` : `Курс ${courseId}`,
              courseRow ? sqlString(courseRow, 'description') : '',
            )
          }
        }
      }
    } finally {
      await renderer.close()
    }
  }

  await writeFile(path.join(options.outDir, 'courses.json'), `${JSON.stringify(coursesExport, null, 2)}\n`)
  const report: ImportReport = {
    generatedAt: new Date().toISOString(),
    generator: LEGACY_GENERATOR,
    exercises: reportLessons.length,
    screens: reportLessons.reduce((sum, item) => sum + item.screens, 0),
    ruleSteps: reportLessons.reduce((sum, item) => sum + item.ruleSteps, 0),
    draftClickSteps: reportLessons.reduce((sum, item) => sum + item.draftClickSteps, 0),
    warnings,
    outputBytes: await dirSize(options.outDir),
    lessons: reportLessons,
  }
  await writeFile(path.join(options.outDir, 'import-report.json'), `${JSON.stringify(report, null, 2)}\n`)
  return report
}
