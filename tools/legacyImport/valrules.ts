export type LegacyRuleKind = 'select' | 'checked' | 'required' | 'hasFile' | string

export type LegacyValRule = {
  field: string
  kind: LegacyRuleKind
  enabled: boolean
  value: string
  message: string
  weight?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asBool(value: unknown, fallback = true): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === '' || text === '0' || text === 'false' || text === 'no') return false
    if (text === '1' || text === 'true' || text === 'yes') return true
  }
  return fallback
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function asWeight(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function ruleFromUnknown(field: string, kind: string, raw: unknown): LegacyValRule | null {
  if (raw === true || raw === 1 || raw === '1') {
    return { field, kind, enabled: true, value: '', message: '' }
  }
  if (raw === false || raw === 0 || raw === '0' || raw == null) {
    return { field, kind, enabled: false, value: '', message: '' }
  }
  if (!isRecord(raw)) {
    return { field, kind, enabled: true, value: asText(raw), message: '' }
  }
  const enabled = raw.enabled === undefined ? true : asBool(raw.enabled, true)
  return {
    field,
    kind,
    enabled,
    value: asText(raw.value ?? raw.expected ?? raw.val),
    message: asText(raw.message ?? raw.hint ?? raw.msg),
    ...(asWeight(raw.weight) !== undefined ? { weight: asWeight(raw.weight) } : {}),
  }
}

const RULE_KINDS = new Set(['select', 'checked', 'required', 'hasFile', 'file', 'equal', 'equals'])

function looksLikeRuleObject(value: Record<string, unknown>): boolean {
  return 'enabled' in value || 'value' in value || 'message' in value || 'weight' in value
}

function collectFromField(field: string, raw: unknown, out: LegacyValRule[]): void {
  if (!isRecord(raw)) {
    const rule = ruleFromUnknown(field, 'required', raw)
    if (rule) out.push(rule)
    return
  }
  if (looksLikeRuleObject(raw) && typeof raw.type === 'string') {
    const rule = ruleFromUnknown(field, raw.type, raw)
    if (rule) out.push(rule)
    return
  }
  if (looksLikeRuleObject(raw) && !Object.keys(raw).some((key) => RULE_KINDS.has(key))) {
    const kind = typeof raw.rule === 'string' ? raw.rule : 'required'
    const rule = ruleFromUnknown(field, kind, raw)
    if (rule) out.push(rule)
    return
  }
  for (const [kind, value] of Object.entries(raw)) {
    if (kind === 'name' || kind === 'field') continue
    const rule = ruleFromUnknown(field, kind, value)
    if (rule) out.push(rule)
  }
}

export function parseValrules(jsonText: string): { rules: LegacyValRule[]; error?: string } {
  if (!jsonText.trim()) return { rules: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch (error) {
    return { rules: [], error: error instanceof Error ? error.message : String(error) }
  }
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return { rules: [], error: 'steps.json содержит строку, которую нельзя разобрать как JSON' }
    }
  }
  const root = isRecord(parsed) ? parsed : null
  const valrules = root && 'valrules' in root ? root.valrules : parsed
  const rules: LegacyValRule[] = []
  if (Array.isArray(valrules)) {
    for (const item of valrules) {
      if (!isRecord(item)) continue
      const field = asText(item.name ?? item.field ?? item.key)
      if (!field) continue
      collectFromField(field, item, rules)
    }
  } else if (isRecord(valrules)) {
    for (const [field, raw] of Object.entries(valrules)) {
      collectFromField(field, raw, rules)
    }
  }
  return { rules }
}

export function enabledRules(rules: LegacyValRule[]): LegacyValRule[] {
  return rules.filter((rule) => rule.enabled)
}

export function actionForRule(rule: LegacyValRule, tagName: string, inputType: string): 'input' | 'select' | 'click' {
  const tag = tagName.toLowerCase()
  const type = inputType.toLowerCase()
  if (rule.kind === 'select' || tag === 'select') return 'select'
  if (rule.kind === 'checked' || type === 'checkbox' || type === 'radio') return 'click'
  if (rule.kind === 'hasFile' || rule.kind === 'file' || type === 'file' || type === 'submit' || type === 'button') return 'click'
  if (tag === 'button' || tag === 'a') return 'click'
  return 'input'
}

export function instructionForRule(action: 'input' | 'select' | 'click', rule: LegacyValRule, label: string): string {
  const target = rule.value || label || rule.field
  if (action === 'select') return `Выберите «${target}»`
  if (action === 'click') {
    if (rule.kind === 'checked') return `Отметьте «${label || rule.field}»`
    return `Нажмите «${label || rule.field}»`
  }
  return `Введите «${rule.value || label || rule.field}»`
}
