import { normalizeText } from '../../shared/lesson.ts'
import { isValidInn, isValidSnils } from './checksum.ts'
import type { DataCategory } from './types.ts'

export { normalizeText }

export const PHONE_RE = /(?<!\d)(?:\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/g
export const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
export const INN_RE = /(?<!\d)(?:\d{10}|\d{12})(?!\d)/g
export const SNILS_RE = /\b\d{3}-\d{3}-\d{3}[\s-]\d{2}\b/g
export const CONTRACT_RE = /(?:договор|контракт|соглашение|сч[её]т|акт)\s*(?:№|N|#)?\s*[\dА-Яа-яA-Za-z/-]{3,20}/gi
export const ORG_RE = /(?:ООО|ПАО|ЗАО|ОАО|НКО|ФГУП|МУП|ГБУ|АО|ИП)\s+(?:[«"„][^»"“]{2,60}[»"“]|[А-ЯЁ][а-яёА-ЯЁ0-9\s-]{1,40})/g
export const FIO_INITIALS_RE = /[А-ЯЁ][а-яё]{2,25}\s+[А-ЯЁ]\.\s*[А-ЯЁ]\./g
export const FIO_INITIALS_REV_RE = /[А-ЯЁ]\.\s*[А-ЯЁ]\.\s+[А-ЯЁ][а-яё]{2,25}/g

const WORD_CHAR = /[\p{L}\p{N}_]/u

export function isWordChar(ch: string | undefined): boolean {
  return !!ch && WORD_CHAR.test(ch)
}

function matches(re: RegExp, text: string): boolean {
  return new RegExp(re.source, re.flags.replace('g', '')).test(text)
}

export function classifyValue(value: string, hint?: { label?: string; inputType?: string; placeholder?: string }): DataCategory {
  const text = normalizeText(value)
  const context = `${hint?.label ?? ''} ${hint?.placeholder ?? ''} ${hint?.inputType ?? ''}`.toLowerCase()
  if (!text) return 'other'
  if (hint?.inputType === 'email' || matches(EMAIL_RE, text)) return 'email'
  if (hint?.inputType === 'tel' || matches(PHONE_RE, text)) return 'phone'
  const digits = text.replace(/\D/g, '')
  if ((digits.length === 10 || digits.length === 12) && isValidInn(digits) && digits === text.replace(/\s/g, '')) return 'inn'
  if (isValidSnils(text)) return 'snils'
  if (matches(CONTRACT_RE, text)) return 'contract'
  if (matches(ORG_RE, text)) return 'org'
  if (matches(FIO_INITIALS_RE, text) || matches(FIO_INITIALS_REV_RE, text)) return 'person_initials'
  if (looksLikeDate(text) || hint?.inputType === 'date') return 'date'
  if (/^https?:\/\//i.test(text) || hint?.inputType === 'url') return 'url'
  if (looksLikeFio(text)) return 'person_fio'
  if (/адрес|address/.test(context)) return 'address'
  if (/mail|почт/.test(context) && text.includes('@')) return 'email'
  if (/тел|phone|моб/.test(context) && /\d{10,}/.test(digits)) return 'phone'
  if (/снилс/.test(context) && digits.length === 11) return 'snils'
  if (/инн/.test(context) && (digits.length === 10 || digits.length === 12)) return 'inn'
  if (/фио|фамилия|сотрудник|ответствен/.test(context)) return 'person_fio'
  if (/договор|контракт/.test(context)) return 'contract'
  if (/дата/.test(context)) return 'date'
  return 'other'
}

export function looksLikeDate(value: string): boolean {
  return /^\d{2}\.\d{2}\.\d{4}$/.test(value) || /^\d{4}-\d{2}-\d{2}$/.test(value) || /^\d{2}\/\d{2}\/\d{4}$/.test(value)
}

export function looksLikeFio(value: string): boolean {
  return /^[А-ЯЁ][а-яё]+(?:\s+[А-ЯЁ][а-яё]+){1,2}$/.test(value)
}
