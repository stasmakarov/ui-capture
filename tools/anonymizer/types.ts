/** Категории данных в словаре курса и таблице замен. */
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

export type DictionaryEntry = {
  /** Исходное реальное значение (нормализованный ключ для сопоставления — trim + схлопывание пробелов). */
  real: string
  /** Фиктивное значение для замены. */
  fake: string
  /** Категория данных (для согласованной генерации и подсказок). */
  category: DataCategory
  /** Откуда правило впервые попало в словарь. */
  source: DictionarySource
  /** ISO-8601 дата создания/обновления. */
  updatedAt: string
  /** ID уроков, в которых правило применялось (для диагностики). */
  usedInLessons: string[]
}

export type CourseDictionary = {
  version: 1
  courseId: string | null
  courseTitle: string | null
  updatedAt: string
  entries: DictionaryEntry[]
}

export type CandidateSource = 'input' | 'select_option' | 'screen_selection' | 'format_hint' | 'dictionary' | 'manual'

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

export type ScanResult = {
  candidates: AnonymizeCandidate[]
  selectGroups: SelectGroupCandidate[]
  dictionaryHits: DictionaryHit[]
  formatHints: FormatHint[]
}

export type SuggestItem = {
  real: string
  category?: DataCategory
  groupKey?: string
  label?: string
  inputType?: string
  placeholder?: string
}

export type Suggestion = {
  real: string
  fake: string
  category: DataCategory
}

export type ReplaceRule = {
  real: string
  fake: string
  action?: 'replace' | 'keep'
}

export type ScreenHtmlMap = Record<string, string>

export type ApplyLessonResult = {
  lesson: import('../../shared/lesson.ts').Lesson
  screens: ScreenHtmlMap
  appliedCount: number
  screensUpdated: number
}

export const DATA_CATEGORIES: readonly DataCategory[] = [
  'person_fio',
  'person_initials',
  'org',
  'phone',
  'email',
  'inn',
  'snils',
  'contract',
  'date',
  'address',
  'url',
  'select_option',
  'other',
]

export const DICTIONARY_SOURCES: readonly DictionarySource[] = [
  'input',
  'select_option',
  'screen_selection',
  'format_hint',
  'manual',
]
