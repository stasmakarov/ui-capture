import type { Lesson } from '../../shared/lesson.ts'
import { querySelectorPiercing } from '../../shared/frozenDom.ts'
import { isValidInn, isValidSnils } from './checksum.ts'
import { findDictionaryEntry } from './dictionary.ts'
import {
  fieldLabel,
  forEachHtmlElement,
  forEachHtmlText,
  isSecretInput,
  isSkippedInput,
  optionText,
  optionValue,
  parseHtml,
} from './htmlWalk.ts'
import {
  classifyValue,
  CONTRACT_RE,
  EMAIL_RE,
  FIO_INITIALS_RE,
  FIO_INITIALS_REV_RE,
  INN_RE,
  normalizeText,
  ORG_RE,
  PHONE_RE,
  SNILS_RE,
} from './text.ts'
import type {
  AnonymizeCandidate,
  CourseDictionary,
  DataCategory,
  DictionaryHit,
  FormatHint,
  FormatHintKind,
  ScanResult,
  ScreenHtmlMap,
  SelectGroupCandidate,
} from './types.ts'

type TextChunk = {
  text: string
  field: string
  screenId: string | null
}

const REPLACE_ATTRS = ['value', 'placeholder', 'title', 'aria-label', 'alt', 'data-value', 'href'] as const

export function scanLesson(lesson: Lesson, screens: ScreenHtmlMap, dictionary: CourseDictionary | null = null): ScanResult {
  const chunks = collectTextChunks(lesson, screens)
  const selectGroups = extractSelectGroups(lesson, screens, dictionary)
  const candidates = extractInputCandidates(lesson, screens, dictionary)
  const dictionaryHits = dictionary ? findDictionaryHits(chunks, dictionary) : []
  const formatHints = findFormatHints(chunks)
  return { candidates, selectGroups, dictionaryHits, formatHints }
}

export function extractInputCandidates(
  lesson: Lesson,
  screens: ScreenHtmlMap,
  dictionary: CourseDictionary | null = null,
): AnonymizeCandidate[] {
  const byReal = new Map<string, AnonymizeCandidate>()

  const add = (raw: string, field: string, screenId: string | null, category?: DataCategory) => {
    const real = normalizeText(raw)
    if (!real) return
    const current = byReal.get(real)
    if (current) {
      current.occurrences += 1
      if (screenId && !current.screenIds.includes(screenId)) current.screenIds.push(screenId)
      return
    }
    const hit = dictionary ? findDictionaryEntry(dictionary, real) : undefined
    byReal.set(real, {
      real,
      fake: hit?.fake ?? '',
      category: hit?.category ?? category ?? classifyValue(real),
      source: 'input',
      field,
      screenIds: screenId ? [screenId] : [],
      occurrences: 1,
    })
  }

  for (const step of lesson.steps) {
    if (step.action === 'key') continue
    if (step.action !== 'input' && step.action !== 'select') continue
    const screen = lesson.screens.find((item) => item.id === step.screenId)
    const hotspot = screen?.hotspots.find((item) => item.id === step.hotspotId)
    const label = hotspot?.label ? `Шаг ${step.index + 1}: «${hotspot.label}»` : `Шаг ${step.index + 1}`
    if (step.expectedValue) add(step.expectedValue, `${label}: expectedValue`, step.screenId, classifyValue(step.expectedValue, { label: hotspot?.label, inputType: hotspot?.inputType, placeholder: hotspot?.placeholder }))
    if (step.expectedText) add(step.expectedText, `${label}: expectedText`, step.screenId, classifyValue(step.expectedText, { label: hotspot?.label }))
  }

  for (const screen of lesson.screens) {
    const html = screens[screen.id]
    if (!html) continue
    const document = parseHtml(html).window.document
    forEachHtmlElement(document, (el) => {
      if (el.tagName === 'INPUT') {
        if (isSkippedInput(el) || isSecretInput(el)) return
        const value = (el as HTMLInputElement).value || el.getAttribute('value') || ''
        if (!normalizeText(value)) return
        const label = fieldLabel(el)
        add(value, `Поле «${label}»`, screen.id, classifyValue(value, {
          label,
          inputType: el.getAttribute('type') ?? undefined,
          placeholder: el.getAttribute('placeholder') ?? undefined,
        }))
        const hotspot = screen.hotspots.find((item) => item.label === normalizeText(value) || item.label === value)
        if (hotspot) add(value, `Хотспот «${hotspot.label}»`, screen.id)
      }
      if (el.tagName === 'TEXTAREA') {
        const value = (el as HTMLTextAreaElement).value || el.textContent || ''
        if (!normalizeText(value)) return
        add(value, `Поле «${fieldLabel(el)}»`, screen.id)
      }
    })
  }

  return [...byReal.values()]
}

export function extractSelectGroups(
  lesson: Lesson,
  screens: ScreenHtmlMap,
  dictionary: CourseDictionary | null = null,
): SelectGroupCandidate[] {
  const groups = new Map<string, SelectGroupCandidate>()

  const addGroup = (groupKey: string, label: string, screenId: string, options: Array<{ value: string; text: string }>) => {
    const unique: Array<{ value: string; text: string }> = []
    const seen = new Set<string>()
    for (const option of options) {
      const text = normalizeText(option.text)
      const value = option.value
      if (!text && !value) continue
      const key = `${value}\u0000${text}`
      if (seen.has(key)) continue
      seen.add(key)
      unique.push({ value, text: text || value })
    }
    if (unique.length === 0) return
    const current = groups.get(groupKey)
    if (current) {
      if (!current.screenIds.includes(screenId)) current.screenIds.push(screenId)
      for (const option of unique) {
        if (!current.options.some((item) => item.value === option.value && item.text === option.text)) {
          current.options.push(decorateOption(option, dictionary))
        }
      }
      return
    }
    groups.set(groupKey, {
      groupKey,
      label,
      field: `Список «${label}»: ${unique.length} значений`,
      screenIds: [screenId],
      options: unique.map((option) => decorateOption(option, dictionary)),
    })
  }

  for (const screen of lesson.screens) {
    const html = screens[screen.id]
    if (!html) continue
    const document = parseHtml(html).window.document
    forEachHtmlElement(document, (el) => {
      if (el.tagName === 'SELECT') {
        const label = selectLabel(el, screen)
        const options = [...el.querySelectorAll('option')].map((option) => ({
          value: optionValue(option),
          text: optionText(option),
        }))
        addGroup(`select:${screen.id}:${cssPath(el)}`, label, screen.id, options)
      }
      if (el.tagName === 'DATALIST') {
        const label = fieldLabel(el) || el.id || 'datalist'
        const options = [...el.querySelectorAll('option')].map((option) => ({
          value: optionValue(option),
          text: optionText(option),
        }))
        addGroup(`datalist:${screen.id}:${cssPath(el)}`, label, screen.id, options)
      }
      const role = (el.getAttribute('role') || '').toLowerCase()
      if (role === 'listbox' || role === 'menu') {
        const label = fieldLabel(el)
        const optionRole = role === 'menu' ? 'menuitem' : 'option'
        const options = [...el.querySelectorAll(`[role="${optionRole}"]`)].map((option) => ({
          value: option.getAttribute('data-value') || optionText(option),
          text: optionText(option),
        }))
        addGroup(`${role}:${screen.id}:${cssPath(el)}`, label, screen.id, options)
      }
    })
    for (const hotspot of screen.hotspots) {
      if (hotspot.options?.length) {
        addGroup(
          `hotspot:${screen.id}:${hotspot.id}`,
          hotspot.label || hotspot.id,
          screen.id,
          hotspot.options.map((option) => ({ value: option.value, text: option.text })),
        )
      }
    }
  }

  for (const group of groups.values()) {
    group.field = `Список «${group.label}»: ${group.options.length} значений`
  }
  return [...groups.values()]
}

function decorateOption(option: { value: string; text: string }, dictionary: CourseDictionary | null) {
  const hit = dictionary
    ? findDictionaryEntry(dictionary, option.text) ?? findDictionaryEntry(dictionary, option.value)
    : undefined
  return {
    value: option.value,
    text: option.text,
    fake: hit?.fake ?? '',
    fakeValue: hit?.fake ?? '',
  }
}

function selectLabel(el: Element, screen: Lesson['screens'][number]): string {
  const htmlId = el.getAttribute('data-hotspot')
  const hotspot = screen.hotspots.find((item) => item.id === htmlId)
    ?? screen.hotspots.find((item) => {
      try {
        return !!querySelectorPiercing(el.ownerDocument, item.selector) && querySelectorPiercing(el.ownerDocument, item.selector) === el
      } catch {
        return false
      }
    })
  if (hotspot?.label) return hotspot.label
  return fieldLabel(el)
}

function cssPath(el: Element): string {
  if (el.id) return `#${el.id}`
  const name = el.getAttribute('name')
  if (name) return `${el.tagName.toLowerCase()}[name="${name}"]`
  return `${el.tagName.toLowerCase()}:${fieldLabel(el)}`
}

export function findDictionaryHits(chunks: TextChunk[], dictionary: CourseDictionary): DictionaryHit[] {
  const hits: DictionaryHit[] = []
  for (const entry of dictionary.entries) {
    const real = normalizeText(entry.real)
    if (!real) continue
    const screenIds: string[] = []
    const fields: string[] = []
    let occurrences = 0
    for (const chunk of chunks) {
      const count = countNormalizedMatches(chunk.text, real)
      if (count === 0) continue
      occurrences += count
      if (chunk.screenId && !screenIds.includes(chunk.screenId)) screenIds.push(chunk.screenId)
      if (!fields.includes(chunk.field)) fields.push(chunk.field)
    }
    if (occurrences === 0) continue
    hits.push({
      real,
      fake: entry.fake,
      category: entry.category,
      screenIds,
      occurrences,
      fields,
    })
  }
  return hits
}

export function findFormatHints(chunks: TextChunk[]): FormatHint[] {
  const found = new Map<string, FormatHint>()
  const add = (raw: string, kind: FormatHintKind, category: DataCategory, chunk: TextChunk) => {
    const real = normalizeText(raw)
    if (!real) return
    const key = `${kind}:${real}`
    const current = found.get(key)
    if (current) {
      current.occurrences += 1
      if (chunk.screenId && !current.screenIds.includes(chunk.screenId)) current.screenIds.push(chunk.screenId)
      if (!current.fields.includes(chunk.field)) current.fields.push(chunk.field)
      return
    }
    found.set(key, {
      real,
      category,
      kind,
      confirmed: false,
      screenIds: chunk.screenId ? [chunk.screenId] : [],
      occurrences: 1,
      fields: [chunk.field],
    })
  }

  for (const chunk of chunks) {
    for (const match of matchAll(PHONE_RE, chunk.text)) add(match, 'phone', 'phone', chunk)
    for (const match of matchAll(EMAIL_RE, chunk.text)) add(match, 'email', 'email', chunk)
    for (const match of matchAll(INN_RE, chunk.text)) {
      if (isValidInn(match)) add(match, 'inn', 'inn', chunk)
    }
    for (const match of matchAll(SNILS_RE, chunk.text)) {
      if (isValidSnils(match)) add(match, 'snils', 'snils', chunk)
    }
    for (const match of matchAll(CONTRACT_RE, chunk.text)) add(match, 'contract', 'contract', chunk)
    for (const match of matchAll(ORG_RE, chunk.text)) add(match, 'org', 'org', chunk)
    for (const match of matchAll(FIO_INITIALS_RE, chunk.text)) add(match, 'person_initials', 'person_initials', chunk)
    for (const match of matchAll(FIO_INITIALS_REV_RE, chunk.text)) add(match, 'person_initials', 'person_initials', chunk)
  }
  return [...found.values()]
}

export function collectTextChunks(lesson: Lesson, screens: ScreenHtmlMap): TextChunk[] {
  const chunks: TextChunk[] = []
  const push = (text: string | undefined, field: string, screenId: string | null) => {
    if (!text) return
    chunks.push({ text, field, screenId })
  }
  push(lesson.title, 'title', null)
  push(lesson.description, 'description', null)
  push(lesson.sourceSite, 'sourceSite', null)
  for (const screen of lesson.screens) {
    push(screen.title, `screens.${screen.id}.title`, screen.id)
    push(screen.url, `screens.${screen.id}.url`, screen.id)
    try {
      const parsed = new URL(screen.url)
      for (const [key, value] of parsed.searchParams) {
        push(key, `screens.${screen.id}.url.query`, screen.id)
        push(value, `screens.${screen.id}.url.query`, screen.id)
      }
    } catch {
      /* не URL */
    }
    for (const hotspot of screen.hotspots) {
      push(hotspot.label, `hotspots.${hotspot.id}.label`, screen.id)
      push(hotspot.placeholder, `hotspots.${hotspot.id}.placeholder`, screen.id)
      if (hotspot.options) {
        for (const option of hotspot.options) {
          push(option.value, `hotspots.${hotspot.id}.options`, screen.id)
          push(option.text, `hotspots.${hotspot.id}.options`, screen.id)
        }
      }
    }
    const html = screens[screen.id]
    if (!html) continue
    const document = parseHtml(html).window.document
    forEachHtmlText(document, ({ node, parent }) => {
      if (parent && isSecretInput(parent)) return
      push(node.nodeValue ?? '', `html.${screen.id}.text`, screen.id)
    })
    forEachHtmlElement(document, (el) => {
      if (isSecretInput(el)) return
      if (el.tagName === 'INPUT' && isSkippedInput(el)) return
      for (const attr of REPLACE_ATTRS) {
        if (!el.hasAttribute(attr)) continue
        if (el.tagName === 'INPUT' && attr === 'value' && isSkippedInput(el)) continue
        push(el.getAttribute(attr) ?? '', `html.${screen.id}.${attr}`, screen.id)
      }
      if (el.tagName === 'TEXTAREA') push(el.textContent ?? '', `html.${screen.id}.textarea`, screen.id)
      if (el.tagName === 'OPTION') {
        push(optionText(el), `html.${screen.id}.option`, screen.id)
        push(optionValue(el), `html.${screen.id}.option.value`, screen.id)
      }
    })
  }
  for (const step of lesson.steps) {
    if (step.action !== 'key') {
      push(step.expectedValue, `steps.${step.id}.expectedValue`, step.screenId)
      push(step.expectedText, `steps.${step.id}.expectedText`, step.screenId)
    }
    push(step.instruction, `steps.${step.id}.instruction`, step.screenId)
    push(step.hint, `steps.${step.id}.hint`, step.screenId)
    push(step.errorText, `steps.${step.id}.errorText`, step.screenId)
    push(step.narration, `steps.${step.id}.narration`, step.screenId)
  }
  return chunks
}

export function countOccurrences(lesson: Lesson, screens: ScreenHtmlMap, text: string): {
  screens: string[]
  screenCount: number
  totalMatches: number
  sampleFields: string[]
} {
  const needle = normalizeText(text)
  const screenIds: string[] = []
  const sampleFields: string[] = []
  let totalMatches = 0
  if (!needle) return { screens: [], screenCount: 0, totalMatches: 0, sampleFields: [] }
  for (const chunk of collectTextChunks(lesson, screens)) {
    const count = countNormalizedMatches(chunk.text, needle)
    if (count === 0) continue
    totalMatches += count
    if (chunk.screenId && !screenIds.includes(chunk.screenId)) screenIds.push(chunk.screenId)
    if (sampleFields.length < 8 && !sampleFields.includes(chunk.field)) sampleFields.push(chunk.field)
  }
  return { screens: screenIds, screenCount: screenIds.length, totalMatches, sampleFields }
}

function countNormalizedMatches(haystack: string, needle: string): number {
  if (!needle) return 0
  const source = haystack.replace(/\u00a0/g, ' ')
  const exact = source.split(needle).length - 1
  if (exact > 0) return exact
  if (needle.length < 3) return 0
  const lowerHay = source.toLocaleLowerCase('ru')
  const lowerNeedle = needle.toLocaleLowerCase('ru')
  return lowerHay.split(lowerNeedle).length - 1
}

function matchAll(re: RegExp, text: string): string[] {
  const copy = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
  return [...text.matchAll(copy)].map((item) => item[0] ?? '').filter(Boolean)
}
