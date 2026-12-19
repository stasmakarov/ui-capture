import {
  instructionForStep,
  instructionIsCustom,
  parseLesson,
  selectDisplayValue,
  type Lesson,
} from '../../shared/lesson.ts'
import { querySelectorPiercing } from '../../shared/frozenDom.ts'
import {
  forEachHtmlElement,
  forEachHtmlText,
  isSecretInput,
  optionText,
  parseHtml,
  serializeHtml,
  SKIP_TAGS,
} from './htmlWalk.ts'
import { isWordChar } from './text.ts'
import type { ApplyLessonResult, ReplaceRule, ScreenHtmlMap } from './types.ts'

const HTML_ATTRS = ['value', 'placeholder', 'title', 'aria-label', 'alt', 'data-value', 'href'] as const

export type CompiledRule = {
  real: string
  fake: string
  caseInsensitive: boolean
}

export function prepareRules(rules: ReplaceRule[]): CompiledRule[] {
  const prepared: CompiledRule[] = []
  const seen = new Set<string>()
  for (const rule of rules) {
    if (rule.action === 'keep') continue
    const real = rule.real
    const fake = rule.fake
    if (!real || real === fake) continue
    const key = real.length >= 3 ? real.toLocaleLowerCase('ru') : real
    if (seen.has(key)) continue
    seen.add(key)
    prepared.push({
      real,
      fake,
      caseInsensitive: real.length >= 3,
    })
  }
  prepared.sort((a, b) => b.real.length - a.real.length || a.real.localeCompare(b.real, 'ru'))
  return prepared
}

/**
 * Однопроходная замена: найденный фрагмент больше не сканируется,
 * поэтому цепочки A → B → C и перекрёстные циклы не возникают.
 */
export function replaceInText(text: string, rules: CompiledRule[] | ReplaceRule[]): string {
  const compiled = isCompiled(rules) ? rules : prepareRules(rules)
  if (!text || compiled.length === 0) return text
  let out = ''
  let index = 0
  while (index < text.length) {
    const match = matchAt(text, index, compiled)
    if (!match) {
      out += text[index]
      index += 1
      continue
    }
    out += applyCase(match.original, match.rule.fake)
    index += match.original.length
  }
  return out
}

function isCompiled(rules: CompiledRule[] | ReplaceRule[]): rules is CompiledRule[] {
  return rules.length === 0 || 'caseInsensitive' in (rules[0] as CompiledRule)
}

function matchAt(text: string, index: number, rules: CompiledRule[]): { rule: CompiledRule; original: string } | null {
  for (const rule of rules) {
    const original = text.slice(index, index + rule.real.length)
    if (original.length !== rule.real.length) continue
    const equal = rule.caseInsensitive
      ? original.toLocaleLowerCase('ru') === rule.real.toLocaleLowerCase('ru')
      : original === rule.real
    if (!equal) continue
    if (!boundariesOk(text, index, original, rule.real)) continue
    return { rule, original }
  }
  return null
}

function boundariesOk(text: string, index: number, original: string, real: string): boolean {
  const composite = /[\s«»"„“@/.:№#()+-]/.test(real)
  const before = index > 0 ? text[index - 1] : undefined
  const after = text[index + original.length]
  if (composite) {
    if (isWordChar(real[0]) && isWordChar(before)) return false
    const last = real[real.length - 1]
    if (isWordChar(last) && isWordChar(after)) return false
    return true
  }
  if (isWordChar(before) || isWordChar(after)) return false
  return true
}

export function applyCase(original: string, fake: string): string {
  if (!original || !fake) return fake
  const letters = original.replace(/[^\p{L}]/gu, '')
  if (!letters) return fake
  if (letters === letters.toLocaleUpperCase('ru') && letters !== letters.toLocaleLowerCase('ru')) {
    return fake.toLocaleUpperCase('ru')
  }
  if (letters === letters.toLocaleLowerCase('ru') && letters !== letters.toLocaleUpperCase('ru')) {
    return fake.toLocaleLowerCase('ru')
  }
  return fake
}

export function replaceInUrl(url: string, rules: CompiledRule[] | ReplaceRule[]): string {
  const compiled = isCompiled(rules) ? rules : prepareRules(rules)
  if (!url) return url
  try {
    const parsed = new URL(url)
    parsed.username = replaceInText(parsed.username, compiled)
    parsed.password = replaceInText(parsed.password, compiled)
    parsed.hostname = replaceInText(parsed.hostname, compiled)
    parsed.pathname = encodePath(replaceInText(decodeSafe(parsed.pathname), compiled))
    if (parsed.hash) {
      const hash = decodeSafe(parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash)
      parsed.hash = replaceInText(hash, compiled)
    }
    const next = new URLSearchParams()
    for (const [key, value] of parsed.searchParams) {
      next.append(replaceInText(key, compiled), replaceInText(value, compiled))
    }
    parsed.search = next.toString()
    return replaceInText(parsed.toString(), compiled)
  } catch {
    return replaceInText(url, compiled)
  }
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function encodePath(value: string): string {
  return value.split('/').map((part) => encodeURIComponent(part).replace(/%2F/g, '/')).join('/')
}

export function replaceInHtml(html: string, rules: CompiledRule[] | ReplaceRule[]): string {
  const compiled = isCompiled(rules) ? rules : prepareRules(rules)
  if (!html || compiled.length === 0) return html
  const dom = parseHtml(html)
  const document = dom.window.document
  forEachHtmlText(document, ({ node, parent }) => {
    if (parent && SKIP_TAGS.has(parent.tagName)) return
    if (parent && isSecretInput(parent)) return
    const next = replaceInText(node.nodeValue ?? '', compiled)
    if (next !== node.nodeValue) node.nodeValue = next
  })
  forEachHtmlElement(document, (el) => {
    if (SKIP_TAGS.has(el.tagName)) return
    if (isSecretInput(el)) return
    if (el.tagName === 'TEXTAREA') {
      const current = el.textContent ?? ''
      const next = replaceInText(current, compiled)
      if (next !== current) el.textContent = next
    }
    if (el.tagName === 'OPTION') {
      const text = optionText(el)
      const nextText = replaceInText(el.textContent ?? '', compiled)
      if (nextText !== (el.textContent ?? '')) el.textContent = nextText
      const value = el.getAttribute('value')
      if (value !== null) {
        const replaced = replaceInText(value, compiled)
        if (replaced !== value) el.setAttribute('value', replaced)
        else if (text && replaceInText(text, compiled) !== text && value === text) {
          el.setAttribute('value', replaceInText(text, compiled))
        }
      }
    }
    for (const attr of HTML_ATTRS) {
      if (!el.hasAttribute(attr)) continue
      if (el.tagName === 'OPTION' && attr === 'value') continue
      const current = el.getAttribute(attr) ?? ''
      const next = attr === 'href' ? replaceHref(current, compiled) : replaceInText(current, compiled)
      if (next !== current) el.setAttribute(attr, next)
    }
  })
  return serializeHtml(dom, html)
}

function replaceHref(href: string, rules: CompiledRule[]): string {
  if (/^https?:\/\//i.test(href) || href.includes('?')) return replaceInUrl(href, rules)
  return replaceInText(href, rules)
}

export function applyReplacementsToLesson(
  lesson: Lesson,
  screens: ScreenHtmlMap,
  rules: ReplaceRule[],
): ApplyLessonResult {
  const compiled = prepareRules(rules)
  const customInstruction = new Map<string, boolean>()
  for (const step of lesson.steps) customInstruction.set(step.id, instructionIsCustom(lesson, step))

  const nextScreens: ScreenHtmlMap = { ...screens }
  let screensUpdated = 0
  for (const screen of lesson.screens) {
    const html = screens[screen.id]
    if (!html) continue
    const replaced = replaceInHtml(html, compiled)
    nextScreens[screen.id] = replaced
    if (replaced !== html) screensUpdated += 1
  }

  const next: Lesson = structuredClone(lesson)
  const replaceField = (value: string) => replaceInText(value, compiled)

  next.title = replaceField(next.title)
  next.description = replaceField(next.description)
  next.sourceSite = replaceField(next.sourceSite)

  for (const screen of next.screens) {
    screen.title = replaceField(screen.title)
    screen.url = replaceInUrl(screen.url, compiled)
    for (const hotspot of screen.hotspots) {
      const previousLabel = hotspot.label
      const previousPlaceholder = hotspot.placeholder
      hotspot.label = replaceField(hotspot.label)
      if (hotspot.placeholder !== undefined) hotspot.placeholder = replaceField(hotspot.placeholder)
      hotspot.selector = replaceSelector(hotspot.selector, compiled, previousLabel, previousPlaceholder)
      if (hotspot.options) {
        hotspot.options = hotspot.options.map((option) => ({
          value: replaceField(option.value),
          text: replaceField(option.text),
        }))
      }
    }
  }

  for (const step of next.steps) {
    if (step.action !== 'key') {
      step.expectedValue = replaceField(step.expectedValue)
      if (step.expectedText !== undefined) step.expectedText = replaceField(step.expectedText)
    }
    step.hint = replaceField(step.hint)
    step.errorText = replaceField(step.errorText)
    if (step.narration !== undefined) step.narration = replaceField(step.narration)
  }

  syncSelectSteps(next, nextScreens)
  rebuildInstructions(next, customInstruction, compiled)

  return {
    lesson: parseLesson(next),
    screens: nextScreens,
    appliedCount: compiled.length,
    screensUpdated,
  }
}

function replaceSelector(
  selector: string,
  rules: CompiledRule[],
  previousLabel: string,
  previousPlaceholder: string | undefined,
): string {
  let next = selector
  next = replaceAttrLiteral(next, 'aria-label', rules)
  next = replaceAttrLiteral(next, 'value', rules)
  next = replaceAttrLiteral(next, 'placeholder', rules)
  next = replaceAttrLiteral(next, 'title', rules)
  if (previousLabel && next.includes(previousLabel)) next = next.split(previousLabel).join(replaceInText(previousLabel, rules))
  if (previousPlaceholder && next.includes(previousPlaceholder)) {
    next = next.split(previousPlaceholder).join(replaceInText(previousPlaceholder, rules))
  }
  return next
}

function replaceAttrLiteral(selector: string, attr: string, rules: CompiledRule[]): string {
  const re = new RegExp(`\\[${attr}=(["'])(.*?)\\1\\]`, 'g')
  return selector.replace(re, (_full, quote: string, value: string) => {
    const replaced = replaceInText(value, rules)
    return `[${attr}=${quote}${replaced}${quote}]`
  })
}

function syncSelectSteps(lesson: Lesson, screens: ScreenHtmlMap): void {
  for (const step of lesson.steps) {
    if (step.action !== 'select') continue
    const screen = lesson.screens.find((item) => item.id === step.screenId)
    const html = screens[step.screenId]
    if (!screen || !html) continue
    const hotspot = screen.hotspots.find((item) => item.id === step.hotspotId)
    if (!hotspot) continue
    const document = parseHtml(html).window.document
    const target = querySelectorPiercing(document, hotspot.selector)
    if (!target) continue
    const options = target.tagName === 'SELECT'
      ? [...target.querySelectorAll('option')]
      : [...target.querySelectorAll('[role="option"]')]
    const match = options.find((option) => {
      const value = option.getAttribute('value') ?? option.getAttribute('data-value') ?? optionText(option)
      const text = optionText(option)
      return value === step.expectedValue || text === step.expectedText || text === step.expectedValue
    })
    if (!match) continue
    const value = match.getAttribute('value') ?? match.getAttribute('data-value') ?? optionText(match)
    const text = optionText(match)
    step.expectedValue = value
    if (step.expectedText !== undefined || text) step.expectedText = text
  }
}

function rebuildInstructions(lesson: Lesson, customInstruction: Map<string, boolean>, rules: CompiledRule[]): void {
  for (const step of lesson.steps) {
    if (!customInstruction.get(step.id)) {
      const rebuilt = instructionForStep(lesson, step, selectDisplayValue(step))
      step.instruction = replaceInText(rebuilt, rules)
    } else {
      step.instruction = replaceInText(step.instruction, rules)
    }
  }
}

export function previewLessonReplacement(
  lesson: Lesson,
  screens: ScreenHtmlMap,
  rules: ReplaceRule[],
): ApplyLessonResult {
  return applyReplacementsToLesson(lesson, screens, rules)
}
