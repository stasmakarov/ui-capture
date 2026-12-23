import type { AnonymizationStatus } from '../../shared/lesson.ts'

export type DataCategory =
  | 'person_fio'
  | 'person_initials'
  | 'org'
  | 'phone'
  | 'email'
  | 'inn'
  | 'snils'
  | 'contract'
  | 'date'
  | 'address'
  | 'url'
  | 'select_option'
  | 'other'

export type DictionarySource = 'input' | 'select_option' | 'screen_selection' | 'format_hint' | 'manual'
export type CandidateSource = DictionarySource | 'dictionary'

export type AnonymizeCandidate = {
  real: string
  fake: string
  category: DataCategory
  source: CandidateSource
  field: string
  screenIds: string[]
  occurrences: number
}

export type SelectOptionCandidate = {
  value: string
  text: string
  fake: string
  fakeValue: string
}

export type SelectGroupCandidate = {
  groupKey: string
  label: string
  field: string
  screenIds: string[]
  options: SelectOptionCandidate[]
}

export type DictionaryHit = {
  real: string
  fake: string
  category: DataCategory
  screenIds: string[]
  occurrences: number
  fields: string[]
}

export type FormatHintKind =
  | 'phone'
  | 'email'
  | 'inn'
  | 'snils'
  | 'contract'
  | 'org'
  | 'person_initials'

export type FormatHint = {
  real: string
  category: DataCategory
  kind: FormatHintKind
  confirmed: false
  screenIds: string[]
  occurrences: number
  fields: string[]
}

export type ScanPayload = {
  status: AnonymizationStatus
  dictionaryKey: string
  courseTitle: string | null
  hasAudio: boolean
  hasRawCapture: boolean
  candidates: AnonymizeCandidate[]
  selectGroups: SelectGroupCandidate[]
  dictionaryHits: DictionaryHit[]
  formatHints: FormatHint[]
}

export type OccurrencePayload = {
  screens: string[]
  screenCount: number
  totalMatches: number
  sampleFields: string[]
}

export type Suggestion = {
  real: string
  fake: string
  category: DataCategory
}

export type PreviewScreen = {
  screenId: string
  title: string
  replacementsCount: number
  previewHtml: string
}

export type DictionaryEntry = {
  real: string
  fake: string
  category: DataCategory
  source: DictionarySource
  updatedAt: string
  usedInLessons: string[]
}

export type CourseDictionary = {
  version: 1
  courseId: string | null
  courseTitle: string | null
  updatedAt: string
  entries: DictionaryEntry[]
}

export type ApplyRulePayload = {
  real: string
  fake: string
  action: 'replace' | 'keep'
  category?: DataCategory
  source?: DictionarySource
}

export type ReplacementRow = {
  id: string
  real: string
  fake: string
  category: DataCategory
  source: CandidateSource
  field: string
  screenIds: string[]
  occurrences: number
  keep: boolean
}

export type SelectOptionDraft = {
  value: string
  text: string
  fake: string
  fakeValue: string
  keep: boolean
}

export type SelectGroupDraft = {
  groupKey: string
  label: string
  field: string
  screenIds: string[]
  keepAll: boolean
  expanded: boolean
  options: SelectOptionDraft[]
}

export type FormatHintDraft = FormatHint & {
  decision: 'pending' | 'accepted' | 'rejected'
  fake: string
  keep: boolean
}

export type AnonymizerDraft = {
  rows: ReplacementRow[]
  groups: SelectGroupDraft[]
  hints: FormatHintDraft[]
}

export type GuardKind = 'publish' | 'package' | 'trainer'

export const AUDIO_REMINDER =
  'В уроке есть голосовая озвучка. Автоматическое обезличивание не меняет аудио — проверьте записи на упоминание реальных данных'

export const SHORT_VALUE_WARNING =
  'Строка короче 3 символов: замена будет точной по регистру и границам слова, возможны ложные совпадения.'

export const SCREENSHOT_PIXEL_REMINDER =
  'Картинки не обезличиваются автоматически: студия не распознаёт и не скрывает текст на скриншотах.'

const FORMAT_KIND_LABEL: Record<FormatHintKind, string> = {
  phone: 'телефон',
  email: 'email',
  inn: 'ИНН',
  snils: 'СНИЛС',
  contract: 'договор',
  org: 'организация',
  person_initials: 'ФИО',
}

export function normalizeUiText(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

export function catalogAnonymizationStatus(status?: AnonymizationStatus | null): AnonymizationStatus {
  return status ?? 'pending'
}

export const ANONYMIZED_CONFIRMATION = 'Конфиденциальные данные удалены'

export function anonymizationBadgeLabel(status?: AnonymizationStatus | null): string {
  const value = catalogAnonymizationStatus(status)
  if (value === 'done') return 'Обезличен'
  if (value === 'not_needed') return 'Реальных данных нет'
  return 'Не обезличен'
}

export function anonymizationBadgeTone(status?: AnonymizationStatus | null): 'pending' | 'done' | 'not_needed' {
  return catalogAnonymizationStatus(status)
}

export function anonymizeActionLabel(status?: AnonymizationStatus | null): string {
  return catalogAnonymizationStatus(status) === 'pending' ? 'Обезличить' : 'Обезличивание'
}

export function dictionaryHeading(courseTitle: string | null | undefined, dictionaryKey?: string | null): string {
  const title = (courseTitle ?? '').trim()
  if (!title || title === 'Без курса' || dictionaryKey === '_uncategorized') return 'Словарь: Без курса'
  return `Словарь курса: ${title}`
}

export function formatHintKindLabel(kind: FormatHintKind): string {
  return FORMAT_KIND_LABEL[kind]
}

export function ruCount(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(count) % 100
  const last = abs % 10
  if (abs > 10 && abs < 20) return `${count} ${many}`
  if (last === 1) return `${count} ${one}`
  if (last >= 2 && last <= 4) return `${count} ${few}`
  return `${count} ${many}`
}

export function screensFoundLabel(screenCount: number, totalMatches?: number): string {
  const screens = ruCount(screenCount, 'экране', 'экранах', 'экранах')
  if (totalMatches == null) return `найдено на ${screens}`
  return `Найдено на ${screens} (${ruCount(totalMatches, 'совпадение', 'совпадения', 'совпадений')})`
}

export function isShortManualValue(value: string): boolean {
  return normalizeUiText(value).length > 0 && normalizeUiText(value).length < 3
}

export function dictionarySourceOf(source: CandidateSource): DictionarySource {
  return source === 'dictionary' ? 'input' : source
}

export function shouldGuardAnonymize(status?: AnonymizationStatus | null): boolean {
  return catalogAnonymizationStatus(status) === 'pending'
}

export function pendingAnonymizeIds(
  ids: string[],
  statusOf: (id: string) => AnonymizationStatus | undefined,
): string[] {
  return ids.filter((id) => shouldGuardAnonymize(statusOf(id)))
}

export function guardAsIsLabel(kind: GuardKind): string {
  return kind === 'publish' ? 'Отправить как есть' : 'Выгрузить как есть'
}

export function guardTitle(kind: GuardKind, pendingCount: number): string {
  if (kind === 'trainer' && pendingCount > 1) return 'Есть уроки без обезличивания'
  return 'Урок ещё не обезличен'
}

export function rowId(prefix: string, real: string): string {
  return `${prefix}:${normalizeUiText(real)}`
}

export function prettyCandidateField(field: string): string {
  return field.replace(/: expectedValue$/, '').replace(/: expectedText$/, '')
}

export function draftFromScan(scan: ScanPayload): AnonymizerDraft {
  const rows: ReplacementRow[] = []
  const seen = new Set<string>()

  const pushRow = (row: ReplacementRow) => {
    const key = normalizeUiText(row.real)
    if (!key || seen.has(key)) return
    seen.add(key)
    rows.push({ ...row, real: key, id: row.id || rowId(row.source, key) })
  }

  for (const candidate of scan.candidates) {
    pushRow({
      id: rowId('input', candidate.real),
      real: candidate.real,
      fake: candidate.fake,
      category: candidate.category,
      source: candidate.source,
      field: prettyCandidateField(candidate.field),
      screenIds: candidate.screenIds,
      occurrences: candidate.occurrences,
      keep: false,
    })
  }

  for (const hit of scan.dictionaryHits) {
    const screens = screensFoundLabel(hit.screenIds.length)
    pushRow({
      id: rowId('dictionary', hit.real),
      real: hit.real,
      fake: hit.fake,
      category: hit.category,
      source: 'dictionary',
      field: `Из словаря курса (${screens})`,
      screenIds: hit.screenIds,
      occurrences: hit.occurrences,
      keep: false,
    })
  }

  return {
    rows,
    groups: scan.selectGroups.map((group) => ({
      groupKey: group.groupKey,
      label: group.label,
      field: group.field || `Список «${group.label}»: ${group.options.length} значений`,
      screenIds: group.screenIds,
      keepAll: false,
      expanded: false,
      options: group.options.map((option) => ({
        value: option.value,
        text: option.text,
        fake: option.fake,
        fakeValue: option.fakeValue,
        keep: false,
      })),
    })),
    hints: scan.formatHints.map((hint) => ({
      ...hint,
      decision: 'pending',
      fake: '',
      keep: false,
    })),
  }
}

export function scanIsEmpty(scan: ScanPayload): boolean {
  return scan.candidates.length === 0
    && scan.selectGroups.length === 0
    && scan.dictionaryHits.length === 0
    && scan.formatHints.length === 0
}

export function existingFakeValues(draft: AnonymizerDraft): string[] {
  const values = new Set<string>()
  for (const row of draft.rows) if (row.fake.trim()) values.add(row.fake.trim())
  for (const group of draft.groups) {
    for (const option of group.options) {
      if (option.fake.trim()) values.add(option.fake.trim())
      if (option.fakeValue.trim()) values.add(option.fakeValue.trim())
    }
  }
  for (const hint of draft.hints) if (hint.fake.trim()) values.add(hint.fake.trim())
  return [...values]
}

export function highlightNeedles(draft: AnonymizerDraft): string[] {
  const values = new Set<string>()
  for (const row of draft.rows) values.add(row.real)
  for (const group of draft.groups) {
    for (const option of group.options) {
      if (option.text) values.add(option.text)
      if (option.value) values.add(option.value)
    }
  }
  for (const hint of draft.hints) {
    if (hint.decision !== 'rejected') values.add(hint.real)
  }
  return [...values].filter(Boolean).sort((a, b) => b.length - a.length)
}

function putRule(map: Map<string, ApplyRulePayload>, rule: ApplyRulePayload) {
  const real = normalizeUiText(rule.real)
  if (!real) return
  const next: ApplyRulePayload = { ...rule, real, fake: rule.action === 'keep' ? real : rule.fake }
  const current = map.get(real)
  if (!current) {
    map.set(real, next)
    return
  }
  if (current.action === 'keep' && next.action === 'replace' && next.fake.trim()) {
    map.set(real, next)
    return
  }
  if (current.action === 'replace' && !current.fake.trim() && next.fake.trim()) {
    map.set(real, next)
  }
}

export function collectApplyRules(draft: AnonymizerDraft): ApplyRulePayload[] {
  const map = new Map<string, ApplyRulePayload>()
  for (const row of draft.rows) {
    putRule(map, {
      real: row.real,
      fake: row.fake,
      action: row.keep ? 'keep' : 'replace',
      category: row.category,
      source: dictionarySourceOf(row.source),
    })
  }
  for (const group of draft.groups) {
    for (const option of group.options) {
      const keep = group.keepAll || option.keep
      const text = option.text || option.value
      putRule(map, {
        real: text,
        fake: option.fake,
        action: keep ? 'keep' : 'replace',
        category: 'select_option',
        source: 'select_option',
      })
      if (option.value && normalizeUiText(option.value) !== normalizeUiText(text)) {
        putRule(map, {
          real: option.value,
          fake: option.fakeValue || option.fake,
          action: keep ? 'keep' : 'replace',
          category: 'select_option',
          source: 'select_option',
        })
      }
    }
  }
  for (const hint of draft.hints) {
    if (hint.decision !== 'accepted') continue
    putRule(map, {
      real: hint.real,
      fake: hint.fake,
      action: hint.keep ? 'keep' : 'replace',
      category: hint.category,
      source: 'format_hint',
    })
  }
  return [...map.values()]
}

export function rulesReadyForPreview(rules: ApplyRulePayload[]): ApplyRulePayload[] {
  return rules.filter((rule) => rule.action === 'keep' || (rule.fake.trim() !== '' && rule.fake !== rule.real))
}

export function incompleteReplaceRows(draft: AnonymizerDraft): string[] {
  const missing: string[] = []
  for (const row of draft.rows) {
    if (!row.keep && !row.fake.trim()) missing.push(row.real)
  }
  for (const group of draft.groups) {
    if (group.keepAll) continue
    for (const option of group.options) {
      if (!option.keep && !(option.fake.trim() || option.fakeValue.trim())) missing.push(option.text || option.value)
    }
  }
  for (const hint of draft.hints) {
    if (hint.decision === 'accepted' && !hint.keep && !hint.fake.trim()) missing.push(hint.real)
  }
  return missing
}

export function appliedReplaceCount(rules: ApplyRulePayload[]): number {
  return rules.filter((rule) => rule.action !== 'keep' && rule.fake.trim() && rule.fake !== rule.real).length
}

export async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = await response.json() as { error?: string }
    return payload.error ?? fallback
  } catch {
    return fallback
  }
}
