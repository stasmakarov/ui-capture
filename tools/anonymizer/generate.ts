import { fakerRU } from '@faker-js/faker'
import { innWithChecksum, isValidInn, isValidSnils, snilsWithChecksum } from './checksum.ts'
import { classifyValue, looksLikeDate, normalizeText } from './text.ts'
import type { DataCategory, SuggestItem, Suggestion } from './types.ts'

const SAFE_EMAIL_DOMAINS = ['example.ru', 'example.com', 'test-org.ru'] as const
const TEST_PHONE_CODES = ['900', '999', '901', '902', '903'] as const

export function suggestReplacements(input: {
  items: SuggestItem[]
  existingFakes?: string[]
}): Suggestion[] {
  const used = new Set((input.existingFakes ?? []).map((item) => normalizeFake(item)))
  const byReal = new Map<string, Suggestion>()
  const groupUsed = new Map<string, Set<string>>()

  for (const item of input.items) {
    const real = item.real
    const key = normalizeText(real)
    if (!key) continue
    const cached = byReal.get(key)
    if (cached) continue
    const category = item.category ?? classifyValue(real, item)
    const groupKey = item.groupKey
    const groupSet = groupKey ? (groupUsed.get(groupKey) ?? new Set<string>()) : null
    if (groupKey && groupSet && !groupUsed.has(groupKey)) groupUsed.set(groupKey, groupSet)
    const fake = uniqueFake(() => generateFake(real, category, item), real, used, groupSet)
    used.add(normalizeFake(fake))
    groupSet?.add(normalizeFake(fake))
    byReal.set(key, { real, fake, category })
  }

  return input.items
    .map((item) => byReal.get(normalizeText(item.real)))
    .filter((item): item is Suggestion => !!item)
}

export function generateFake(real: string, category: DataCategory, hint?: SuggestItem): string {
  switch (category) {
    case 'phone':
      return fakePhone(real)
    case 'email':
      return fakeEmail()
    case 'inn':
      return fakeInn(real)
    case 'snils':
      return fakeSnils(real)
    case 'date':
      return fakeDate(real)
    case 'person_initials':
      return fakeInitials(real)
    case 'person_fio':
      return fakeFio(real)
    case 'org':
      return fakeOrg(real)
    case 'contract':
      return fakeContract(real)
    case 'select_option':
      return fakeSelectOption(real, hint)
    case 'url':
      return fakeUrl(real)
    case 'address':
      return fakeAddress()
    default:
      return fakeOther(real)
  }
}

function uniqueFake(
  factory: () => string,
  real: string,
  used: Set<string>,
  groupUsed: Set<string> | null,
): string {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const fake = factory().trim() || factory()
    const key = normalizeFake(fake)
    if (!fake || normalizeText(fake) === normalizeText(real)) continue
    if (used.has(key) || groupUsed?.has(key)) continue
    return fake
  }
  const fallback = `${factory()} ${fakerRU.string.alphanumeric(4)}`.trim()
  return fallback
}

function normalizeFake(value: string): string {
  return normalizeText(value).toLocaleLowerCase('ru')
}

function fakePhone(real: string): string {
  const digitsNeeded = [...real].filter((ch) => /\d/.test(ch)).length
  const generated = generatePhoneDigits(Math.max(digitsNeeded, 11))
  let index = 0
  let seenDigit = false
  return [...real].map((ch) => {
    if (!/\d/.test(ch)) return ch
    if (!seenDigit) {
      seenDigit = true
      if ((ch === '7' || ch === '8') && digitsNeeded >= 11) {
        index = 1
        return ch
      }
    }
    const next = generated[index] ?? String(fakerRU.number.int({ min: 0, max: 9 }))
    index += 1
    return next
  }).join('')
}

function generatePhoneDigits(length: number): string {
  const code = fakerRU.helpers.arrayElement([...TEST_PHONE_CODES])
  const rest = fakerRU.string.numeric(Math.max(length - 1, 10)).replace(/^7/, '9')
  const national = `${code}${rest}`.slice(0, 10)
  return `7${national}`.slice(0, length).padEnd(length, '0')
}

function fakeEmail(): string {
  const local = fakerRU.internet.username().toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'user'
  const domain = fakerRU.helpers.arrayElement([...SAFE_EMAIL_DOMAINS])
  return `${local}@${domain}`
}

function fakeInn(real: string): string {
  const digits = real.replace(/\D/g, '')
  const length = digits.length === 12 ? 12 : 10
  const bodyLen = length === 12 ? 10 : 9
  let body = fakerRU.string.numeric(bodyLen)
  if (body === digits.slice(0, bodyLen)) body = fakerRU.string.numeric(bodyLen)
  const inn = innWithChecksum(body)
  return preserveDigitMask(real, inn)
}

function fakeSnils(real: string): string {
  let body = fakerRU.string.numeric(9)
  if (/^0+$/.test(body)) body = '123456789'
  const digits = snilsWithChecksum(body)
  if (!/\D/.test(real) && real.replace(/\D/g, '').length === 11) return digits
  const formatted = `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)} ${digits.slice(9)}`
  if (/\d{3}-\d{3}-\d{3}-\d{2}/.test(real)) return formatted.replace(' ', '-')
  if (/\d{3}-\d{3}-\d{3} \d{2}/.test(real)) return formatted
  return preserveDigitMask(real, digits)
}

function fakeDate(real: string): string {
  const parsed = parseDate(real)
  const base = parsed ?? fakerRU.date.past({ years: 5 })
  const shifted = new Date(base.getTime())
  const delta = fakerRU.number.int({ min: 20, max: 400 }) * (fakerRU.datatype.boolean() ? 1 : -1)
  shifted.setDate(shifted.getDate() + delta)
  if (Number.isNaN(shifted.getTime())) return fakeDate('01.01.2020')
  const dd = String(shifted.getDate()).padStart(2, '0')
  const mm = String(shifted.getMonth() + 1).padStart(2, '0')
  const yyyy = String(shifted.getFullYear())
  if (/^\d{4}-\d{2}-\d{2}$/.test(real)) return `${yyyy}-${mm}-${dd}`
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(real)) return `${dd}/${mm}/${yyyy}`
  if (looksLikeDate(real) || /^\d{2}\.\d{2}\.\d{4}$/.test(real)) return `${dd}.${mm}.${yyyy}`
  return `${dd}.${mm}.${yyyy}`
}

function parseDate(real: string): Date | null {
  let match = real.match(/^(\d{2})\.(\d{2})\.(\d{4})$/)
  if (match) return safeDate(Number(match[3]), Number(match[2]), Number(match[1]))
  match = real.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (match) return safeDate(Number(match[1]), Number(match[2]), Number(match[3]))
  match = real.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (match) return safeDate(Number(match[3]), Number(match[2]), Number(match[1]))
  return null
}

function safeDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

function fakeInitials(real: string): string {
  const sex = guessSex(real)
  const last = fakerRU.person.lastName(sex)
  const first = fakerRU.person.firstName(sex).charAt(0).toUpperCase()
  const middle = fakerRU.person.middleName(sex).charAt(0).toUpperCase()
  if (/^[А-ЯЁ]\.\s*[А-ЯЁ]\.\s+[А-ЯЁ]/.test(real)) {
    const gap = real.includes('. ') ? '. ' : '.'
    const between = /\.\s+[А-ЯЁ]/.test(real) ? ' ' : ' '
    return `${first}.${gap}${middle}.${between}${last}`.replace(/\.\s+\./, '. ')
  }
  const spaced = /\.\s+[А-ЯЁ]\./.test(real) || /\s[А-ЯЁ]\.\s/.test(real)
  return spaced ? `${last} ${first}. ${middle}.` : `${last} ${first}.${middle}.`
}

function fakeFio(real: string): string {
  const parts = normalizeText(real).split(' ').filter(Boolean)
  const sex = guessSex(real)
  const last = fakerRU.person.lastName(sex)
  const first = fakerRU.person.firstName(sex)
  const middle = fakerRU.person.middleName(sex)
  if (parts.length <= 1) return last
  if (parts.length === 2) return `${last} ${first}`
  return `${last} ${first} ${middle}`
}

function fakeOrg(real: string): string {
  const form = real.match(/^(ООО|ПАО|ЗАО|ОАО|НКО|ФГУП|МУП|ГБУ|АО|ИП)(?=$|[\s«"„])/)?.[1] ?? 'ООО'
  if (form === 'ИП') {
    const initials = /[А-ЯЁ]\.\s*[А-ЯЁ]\./.test(real)
    return initials ? `ИП ${fakeInitials(real.replace(/^ИП\s+/, ''))}` : `ИП ${fakeFio(real.replace(/^ИП\s+/, '') || 'Иванов Иван Иванович')}`
  }
  const name = companyStem()
  if (real.includes('«') && real.includes('»')) return `${form} «${name}»`
  if (real.includes('"')) return `${form} "${name}"`
  if (real.includes('„') && real.includes('“')) return `${form} „${name}“`
  if (real.includes('«') || real.includes('"')) return `${form} «${name}»`
  return `${form} ${name}`
}

function companyStem(): string {
  const raw = fakerRU.company.name()
    .replace(/^(ООО|ПАО|ЗАО|ОАО|НКО|ФГУП|МУП|ГБУ|АО|ИП|ОП)\s+/i, '')
    .replace(/[«»"„“]/g, '')
    .trim()
  if (raw) return raw.split(/\s+/).slice(0, 2).join(' ')
  return fakerRU.word.noun()
}

function fakeContract(real: string): string {
  return [...real].map((ch) => (/\d/.test(ch) ? String(fakerRU.number.int({ min: 0, max: 9 })) : ch)).join('')
}

function fakeSelectOption(real: string, hint?: SuggestItem): string {
  const category = classifyValue(real, hint)
  if (category !== 'other' && category !== 'select_option') return generateFake(real, category, hint)
  if (/^[А-ЯЁ][а-яё]+(?:\s+[А-ЯЁ][а-яё]+){1,2}$/.test(real)) return fakeFio(real)
  return fakeOther(real)
}

function fakeUrl(real: string): string {
  try {
    const url = new URL(real)
    url.hostname = `${fakerRU.internet.domainWord()}.example.ru`
    return url.toString()
  } catch {
    return `https://${fakerRU.internet.domainWord()}.example.ru/`
  }
}

function fakeAddress(): string {
  return `${fakerRU.location.city()}, ${fakerRU.location.street()}, ${fakerRU.number.int({ min: 1, max: 80 })}`
}

function fakeOther(real: string): string {
  if (/^\d+$/.test(real)) {
    let next = fakerRU.string.numeric(real.length)
    if (next === real) next = fakerRU.string.numeric(real.length)
    return next
  }
  if (/^[A-Za-z0-9._-]+$/.test(real)) return fakerRU.internet.username()
  const words = normalizeText(real).split(' ').filter(Boolean).length
  if (words >= 2) return fakerRU.lorem.words(Math.min(words, 4))
  return fakerRU.word.noun()
}

function preserveDigitMask(real: string, digits: string): string {
  if (!/\D/.test(real)) return digits
  let index = 0
  return [...real].map((ch) => {
    if (!/\d/.test(ch)) return ch
    const next = digits[index] ?? '0'
    index += 1
    return next
  }).join('')
}

function guessSex(value: string): 'female' | 'male' {
  const text = value.toLowerCase()
  if (/(ова|ева|ина|ая|ья)(?=$|[\s.])/.test(text) || /вна(?=$|[\s.])/.test(text)) return 'female'
  return 'male'
}

export function generatedInnIsValid(value: string): boolean {
  return isValidInn(value.replace(/\D/g, ''))
}

export function generatedSnilsIsValid(value: string): boolean {
  return isValidSnils(value)
}
