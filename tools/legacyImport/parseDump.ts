import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { createGunzip } from 'node:zlib'
import type { Readable } from 'node:stream'

/** Таблицы с персональными данными: значения из дампа не читаем и не сохраняем. */
export const PII_TABLE_NAMES = ['users', 'password_resets', 'service_user'] as const

export const LEGACY_TABLES = [
  'courses',
  'course_quiz',
  'quizzes',
  'quiz_step',
  'steps',
  'scenarios',
  'scenarios_templates',
  'templates',
] as const

export type LegacyTableName = (typeof LEGACY_TABLES)[number]

export type SqlValue = string | number | null

export type SqlRow = Record<string, SqlValue>

export type LegacyDatabase = {
  name: string
  courses: SqlRow[]
  courseQuiz: SqlRow[]
  quizzes: SqlRow[]
  quizStep: SqlRow[]
  steps: SqlRow[]
  scenarios: SqlRow[]
  scenariosTemplates: SqlRow[]
  templates: SqlRow[]
}

export type ParseDumpOptions = {
  db?: string
}

const TABLE_FIELD: Record<LegacyTableName, keyof Omit<LegacyDatabase, 'name'>> = {
  courses: 'courses',
  course_quiz: 'courseQuiz',
  quizzes: 'quizzes',
  quiz_step: 'quizStep',
  steps: 'steps',
  scenarios: 'scenarios',
  scenarios_templates: 'scenariosTemplates',
  templates: 'templates',
}

export function isPiiTable(name: string): boolean {
  const normalized = unquoteIdent(name).toLowerCase()
  if (normalized === 'users' || normalized === 'password_resets' || normalized === 'service_user') return true
  return normalized.startsWith('oauth_')
}

export function isLegacyTable(name: string): name is LegacyTableName {
  return (LEGACY_TABLES as readonly string[]).includes(unquoteIdent(name).toLowerCase())
}

function unquoteIdent(name: string): string {
  const trimmed = name.trim()
  if ((trimmed.startsWith('`') && trimmed.endsWith('`')) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function emptyDatabase(name: string): LegacyDatabase {
  return {
    name,
    courses: [],
    courseQuiz: [],
    quizzes: [],
    quizStep: [],
    steps: [],
    scenarios: [],
    scenariosTemplates: [],
    templates: [],
  }
}

async function isGzipFile(filePath: string): Promise<boolean> {
  if (filePath.endsWith('.gz')) return true
  const handle = await open(filePath, 'r')
  try {
    const buf = Buffer.alloc(2)
    const { bytesRead } = await handle.read(buf, 0, 2, 0)
    return bytesRead === 2 && buf[0] === 0x1f && buf[1] === 0x8b
  } finally {
    await handle.close()
  }
}

async function* iterateUtf8Chunks(filePath: string): AsyncGenerator<string> {
  const gzip = await isGzipFile(filePath)
  const input: Readable = gzip ? createReadStream(filePath).pipe(createGunzip()) : createReadStream(filePath)
  input.setEncoding('utf8')
  for await (const chunk of input) {
    yield typeof chunk === 'string' ? chunk : String(chunk)
  }
}

type ScanState = {
  inSingle: boolean
  inDouble: boolean
  inBacktick: boolean
  escape: boolean
  inLineComment: boolean
  inBlockComment: boolean
}

function freshScan(): ScanState {
  return {
    inSingle: false,
    inDouble: false,
    inBacktick: false,
    escape: false,
    inLineComment: false,
    inBlockComment: false,
  }
}

/**
 * Режет поток SQL на statements по `;` вне строк и комментариев.
 * HTML в `steps.html` содержит переводы строк, поэтому одной построчной нарезки недостаточно:
 * файл читается потоком, а statement собирается до терминатора.
 */
export async function* iterateSqlStatements(filePath: string): AsyncGenerator<string> {
  const state = freshScan()
  let current = ''
  let prev = ''
  for await (const chunk of iterateUtf8Chunks(filePath)) {
    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk[i]!
      const next = chunk[i + 1] ?? ''
      if (state.inLineComment) {
        if (ch === '\n') {
          state.inLineComment = false
          current += ch
        }
        prev = ch
        continue
      }
      if (state.inBlockComment) {
        if (prev === '*' && ch === '/') state.inBlockComment = false
        prev = ch
        continue
      }
      if (!state.inSingle && !state.inDouble && !state.inBacktick) {
        if (ch === '-' && next === '-') {
          state.inLineComment = true
          i += 1
          prev = '-'
          continue
        }
        if (ch === '#') {
          state.inLineComment = true
          prev = ch
          continue
        }
        if (ch === '/' && next === '*') {
          state.inBlockComment = true
          i += 1
          prev = '*'
          continue
        }
      }
      current += ch
      if (state.escape) {
        state.escape = false
        prev = ch
        continue
      }
      if ((state.inSingle || state.inDouble) && ch === '\\') {
        state.escape = true
        prev = ch
        continue
      }
      if (!state.inDouble && !state.inBacktick && ch === '\'') {
        if (state.inSingle && next === '\'') {
          current += next
          i += 1
          prev = '\''
          continue
        }
        state.inSingle = !state.inSingle
        prev = ch
        continue
      }
      if (!state.inSingle && !state.inBacktick && ch === '"') {
        state.inDouble = !state.inDouble
        prev = ch
        continue
      }
      if (!state.inSingle && !state.inDouble && ch === '`') {
        state.inBacktick = !state.inBacktick
        prev = ch
        continue
      }
      if (!state.inSingle && !state.inDouble && !state.inBacktick && ch === ';') {
        const statement = current.slice(0, -1).trim()
        current = ''
        if (statement) yield statement
      }
      prev = ch
    }
  }
  const tail = current.trim()
  if (tail) yield tail
}

function skipWs(sql: string, index: number): number {
  let i = index
  while (i < sql.length && /\s/.test(sql[i]!)) i += 1
  return i
}

function readIdent(sql: string, index: number): { value: string; next: number } | null {
  let i = skipWs(sql, index)
  if (i >= sql.length) return null
  if (sql[i] === '`') {
    const end = sql.indexOf('`', i + 1)
    if (end === -1) return null
    return { value: sql.slice(i + 1, end), next: end + 1 }
  }
  const match = /^[A-Za-z0-9_$.]+/.exec(sql.slice(i))
  if (!match) return null
  return { value: match[0]!, next: i + match[0]!.length }
}

function parseQualifiedName(sql: string, index: number): { db: string | null; table: string; next: number } | null {
  const first = readIdent(sql, index)
  if (!first) return null
  let i = skipWs(sql, first.next)
  if (sql[i] === '.') {
    const second = readIdent(sql, i + 1)
    if (!second) return null
    return { db: first.value, table: second.value, next: second.next }
  }
  return { db: null, table: first.value, next: first.next }
}

function parseCreateTable(statement: string): { db: string | null; table: string; columns: string[] } | null {
  const match = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/i.exec(statement)
  if (!match) return null
  const named = parseQualifiedName(statement, match[0].length)
  if (!named) return null
  const open = statement.indexOf('(', named.next)
  if (open === -1) return { db: named.db, table: named.table, columns: [] }
  const columns: string[] = []
  const body = statement.slice(open + 1)
  const lineRe = /(?:^|,)\s*`([^`]+)`\s+[A-Za-z]/g
  let line: RegExpExecArray | null
  while ((line = lineRe.exec(body))) {
    columns.push(line[1]!)
  }
  return { db: named.db, table: named.table, columns }
}

function decodeMysqlString(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1]!
      i += 1
      if (next === 'n') out += '\n'
      else if (next === 'r') out += '\r'
      else if (next === 't') out += '\t'
      else if (next === '0') out += '\0'
      else if (next === 'Z') out += '\x1a'
      else if (next === 'b') out += '\b'
      else out += next
      continue
    }
    if (ch === '\'' && raw[i + 1] === '\'') {
      out += '\''
      i += 1
      continue
    }
    out += ch
  }
  return out
}

function parseSqlValue(sql: string, index: number): { value: SqlValue; next: number } {
  let i = skipWs(sql, index)
  if (i >= sql.length) throw new Error('Неожиданный конец SQL при разборе VALUES')
  if (sql.slice(i, i + 4).toUpperCase() === 'NULL' && !/[A-Za-z0-9_]/.test(sql[i + 4] ?? '')) {
    return { value: null, next: i + 4 }
  }
  if (sql[i] === '\'' || sql[i] === '"') {
    const quote = sql[i]!
    i += 1
    let raw = ''
    while (i < sql.length) {
      const ch = sql[i]!
      if (ch === '\\' && i + 1 < sql.length) {
        raw += ch + sql[i + 1]!
        i += 2
        continue
      }
      if (ch === quote) {
        if (sql[i + 1] === quote) {
          raw += quote + quote
          i += 2
          continue
        }
        return { value: decodeMysqlString(raw), next: i + 1 }
      }
      raw += ch
      i += 1
    }
    throw new Error('Незакрытая строка в VALUES')
  }
  if (sql[i] === '0' && (sql[i + 1] === 'x' || sql[i + 1] === 'X')) {
    const hex = /^0x[0-9A-Fa-f]*/.exec(sql.slice(i))
    if (hex) return { value: hex[0]!, next: i + hex[0]!.length }
  }
  const num = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(sql.slice(i))
  if (num) {
    const text = num[0]!
    const value = text.includes('.') || /[eE]/.test(text) ? Number(text) : Number.parseInt(text, 10)
    return { value: Number.isFinite(value) ? value : text, next: i + text.length }
  }
  const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))
  if (ident) return { value: ident[0]!, next: i + ident[0]!.length }
  throw new Error(`Не удалось разобрать значение SQL около «${sql.slice(i, i + 24)}»`)
}

function parseInsert(statement: string): { db: string | null; table: string; columns: string[] | null; rows: SqlValue[][] } | null {
  const match = /^INSERT\s+(?:IGNORE\s+)?INTO\s+/i.exec(statement)
  if (!match) return null
  const named = parseQualifiedName(statement, match[0].length)
  if (!named) return null
  let i = skipWs(statement, named.next)
  let columns: string[] | null = null
  if (statement[i] === '(') {
    columns = []
    i += 1
    while (i < statement.length) {
      i = skipWs(statement, i)
      if (statement[i] === ')') {
        i += 1
        break
      }
      const ident = readIdent(statement, i)
      if (!ident) throw new Error(`Некорректный список колонок INSERT INTO ${named.table}`)
      columns.push(ident.value)
      i = skipWs(statement, ident.next)
      if (statement[i] === ',') i += 1
    }
  }
  i = skipWs(statement, i)
  if (statement.slice(i, i + 6).toUpperCase() !== 'VALUES') {
    throw new Error(`INSERT INTO ${named.table} без VALUES`)
  }
  i += 6
  const rows: SqlValue[][] = []
  while (i < statement.length) {
    i = skipWs(statement, i)
    if (i >= statement.length) break
    if (statement[i] === ',') {
      i += 1
      continue
    }
    if (statement[i] !== '(') break
    i += 1
    const row: SqlValue[] = []
    while (i < statement.length) {
      i = skipWs(statement, i)
      if (statement[i] === ')') {
        i += 1
        break
      }
      const parsed = parseSqlValue(statement, i)
      row.push(parsed.value)
      i = skipWs(statement, parsed.next)
      if (statement[i] === ',') i += 1
    }
    rows.push(row)
  }
  return { db: named.db, table: named.table, columns, rows }
}

function rowFromValues(columns: string[], values: SqlValue[]): SqlRow {
  const row: SqlRow = {}
  for (let i = 0; i < columns.length; i += 1) {
    row[columns[i]!] = values[i] ?? null
  }
  return row
}

function ensureDb(databases: Map<string, LegacyDatabase>, name: string): LegacyDatabase {
  const key = name || '_default'
  let db = databases.get(key)
  if (!db) {
    db = emptyDatabase(key)
    databases.set(key, db)
  }
  return db
}

export async function parseDumpFile(filePath: string, options: ParseDumpOptions = {}): Promise<Map<string, LegacyDatabase>> {
  const databases = new Map<string, LegacyDatabase>()
  const columnsByTable = new Map<string, string[]>()
  let currentDb = '_default'
  const wantedDb = options.db?.trim() || null

  for await (const statement of iterateSqlStatements(filePath)) {
    const useMatch = /^USE\s+/i.exec(statement)
    if (useMatch) {
      const ident = readIdent(statement, useMatch[0].length)
      if (ident) currentDb = ident.value
      continue
    }

    const created = parseCreateTable(statement)
    if (created) {
      const dbName = created.db ?? currentDb
      if (wantedDb && dbName !== wantedDb) continue
      if (isPiiTable(created.table)) continue
      if (isLegacyTable(created.table) && created.columns.length) {
        columnsByTable.set(`${dbName}.${created.table.toLowerCase()}`, created.columns)
        ensureDb(databases, dbName)
      }
      continue
    }

    if (!/^INSERT\s+/i.test(statement)) continue

    const into = /^INSERT\s+(?:IGNORE\s+)?INTO\s+/i.exec(statement)
    if (!into) continue
    const named = parseQualifiedName(statement, into[0].length)
    if (!named) continue
    const dbName = named.db ?? currentDb
    if (wantedDb && dbName !== wantedDb) continue
    if (isPiiTable(named.table)) continue
    if (!isLegacyTable(named.table)) continue

    const inserted = parseInsert(statement)
    if (!inserted) continue
    const table = inserted.table.toLowerCase() as LegacyTableName
    const columns = inserted.columns ?? columnsByTable.get(`${dbName}.${table}`)
    if (!columns || columns.length === 0) {
      throw new Error(`Нет описания колонок для INSERT INTO \`${inserted.table}\` (база ${dbName}). В дампе нужен CREATE TABLE или список колонок.`)
    }
    const db = ensureDb(databases, dbName)
    const field = TABLE_FIELD[table]
    for (const values of inserted.rows) {
      db[field].push(rowFromValues(columns, values))
    }
  }

  if (wantedDb && !databases.has(wantedDb)) {
    databases.set(wantedDb, emptyDatabase(wantedDb))
  }
  return databases
}

export function sqlString(row: SqlRow, key: string): string {
  const value = row[key]
  if (value === null || value === undefined) return ''
  return String(value)
}

export function sqlNumber(row: SqlRow, key: string): number | null {
  const value = row[key]
  if (value === null || value === undefined || value === '') return null
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

export function sqlTruthy(value: SqlValue | undefined): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'number') return value !== 0
  const text = value.trim().toLowerCase()
  return text !== '' && text !== '0' && text !== 'false' && text !== 'no'
}
