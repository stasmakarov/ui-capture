import { JSDOM } from 'jsdom'
import { shadowContent } from '../../shared/frozenDom.ts'

export const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT'])

const SKIP_INPUT_TYPES = new Set(['password', 'hidden', 'submit', 'button', 'checkbox', 'radio', 'reset', 'image', 'file'])

export function parseHtml(html: string): JSDOM {
  return new JSDOM(html)
}

export function serializeHtml(dom: JSDOM, original: string): string {
  const serialized = dom.serialize()
  if (/^<!DOCTYPE/i.test(original.trim()) && !/^<!DOCTYPE/i.test(serialized.trim())) {
    return `<!DOCTYPE html>\n${serialized}`
  }
  return serialized
}

export function isSecretInput(el: Element): boolean {
  if (el.tagName !== 'INPUT') return false
  const type = (el.getAttribute('type') || 'text').toLowerCase()
  if (type === 'password') return true
  const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase()
  return autocomplete.includes('password')
}

export function isSkippedInput(el: Element): boolean {
  if (el.tagName !== 'INPUT') return false
  if (isSecretInput(el)) return true
  const type = (el.getAttribute('type') || 'text').toLowerCase()
  return SKIP_INPUT_TYPES.has(type)
}

function childScopes(el: Element): ParentNode[] {
  const scopes: ParentNode[] = []
  const shadow = shadowContent(el)
  if (shadow) scopes.push(shadow)
  if (el.tagName === 'TEMPLATE') {
    const content = (el as HTMLTemplateElement).content
    if (content) scopes.push(content)
  }
  return scopes
}

/** Обход элементов, включая Declarative Shadow DOM `<template shadowrootmode="open">`. */
export function forEachHtmlElement(root: ParentNode, visit: (el: Element) => void): void {
  const seen = new Set<ParentNode>()
  const walk = (scope: ParentNode) => {
    if (seen.has(scope)) return
    seen.add(scope)
    let elements: Element[] = []
    try {
      elements = [...scope.querySelectorAll('*')]
    } catch {
      return
    }
    for (const el of elements) {
      visit(el)
      for (const child of childScopes(el)) walk(child)
    }
  }
  walk(root)
}

export type TextVisit = {
  node: Text
  parent: Element | null
}

/** Текстовые узлы, кроме содержимого script/style/noscript и шаблонов без обхода content. */
export function forEachHtmlText(root: ParentNode, visit: (item: TextVisit) => void): void {
  const seen = new Set<ParentNode>()
  const walkScope = (scope: ParentNode) => {
    if (seen.has(scope)) return
    seen.add(scope)
    const walkNode = (node: Node, parent: Element | null) => {
      if (node.nodeType === 1) {
        const el = node as Element
        if (SKIP_TAGS.has(el.tagName)) return
        if (el.tagName === 'TEMPLATE') {
          const content = (el as HTMLTemplateElement).content
          if (content) walkScope(content)
          return
        }
        for (const child of [...el.childNodes]) walkNode(child, el)
        const shadow = shadowContent(el)
        if (shadow) walkScope(shadow)
        return
      }
      if (node.nodeType === 3 && node.nodeValue) {
        visit({ node: node as Text, parent })
      }
    }
    if (scope.nodeType === 9) {
      const doc = scope as Document
      if (doc.documentElement) walkNode(doc.documentElement, null)
      return
    }
    for (const child of [...scope.childNodes]) walkNode(child, scope.nodeType === 1 ? scope as Element : null)
  }
  walkScope(root)
}

export function fieldLabel(el: Element): string {
  const aria = el.getAttribute('aria-label')?.trim()
  if (aria) return aria
  const labelledBy = el.getAttribute('aria-labelledby')
  if (labelledBy) {
    const root = el.getRootNode() as ParentNode
    const text = labelledBy.split(/\s+/).map((id) => {
      try {
        return root.querySelector?.(`#${cssEscape(id)}`)?.textContent ?? ''
      } catch {
        return ''
      }
    }).join(' ').trim()
    if (text) return text.replace(/\s+/g, ' ')
  }
  if (el.id) {
    try {
      const root = el.getRootNode() as Document | ShadowRoot
      const lab = root.querySelector?.(`label[for="${cssEscape(el.id)}"]`)
      const text = lab?.textContent?.replace(/\s+/g, ' ').trim()
      if (text) return text
    } catch {
      /* некорректный id */
    }
  }
  const placeholder = el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name')
  if (placeholder?.trim()) return placeholder.trim()
  return el.tagName.toLowerCase()
}

function cssEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function optionText(option: Element): string {
  return (option.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export function optionValue(option: Element): string {
  const raw = option.getAttribute('value')
  if (raw !== null) return raw
  return optionText(option)
}
