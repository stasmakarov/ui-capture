import { inflateRawSync } from 'node:zlib'

const CRC_TABLE = new Uint32Array(256)
for (let index = 0; index < 256; index += 1) {
  let crc = index
  for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1)
  CRC_TABLE[index] = crc >>> 0
}

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export type ZipEntry = { path: string; bytes: Uint8Array }

function dosTime(date: Date): { time: number; day: number } {
  const time = (date.getSeconds() >> 1) | (date.getMinutes() << 5) | (date.getHours() << 11)
  const day = date.getDate() | ((date.getMonth() + 1) << 5) | ((date.getFullYear() - 1980) << 9)
  return { time, day }
}

export function zipStore(entries: ZipEntry[], modified = new Date('2026-11-04T00:00:00Z')): Uint8Array {
  const stamp = dosTime(modified)
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.path)
    const crc = crc32(entry.bytes)
    const local = new Uint8Array(30 + name.length + entry.bytes.length)
    const view = new DataView(local.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 0x0800, true)
    view.setUint16(8, 0, true)
    view.setUint16(10, stamp.time, true)
    view.setUint16(12, stamp.day, true)
    view.setUint32(14, crc, true)
    view.setUint32(18, entry.bytes.length, true)
    view.setUint32(22, entry.bytes.length, true)
    view.setUint16(26, name.length, true)
    view.setUint16(28, 0, true)
    local.set(name, 30)
    local.set(entry.bytes, 30 + name.length)
    locals.push(local)
    const central = new Uint8Array(46 + name.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, 0x0800, true)
    centralView.setUint16(10, 0, true)
    centralView.setUint16(12, stamp.time, true)
    centralView.setUint16(14, stamp.day, true)
    centralView.setUint32(16, crc, true)
    centralView.setUint32(20, entry.bytes.length, true)
    centralView.setUint32(24, entry.bytes.length, true)
    centralView.setUint16(28, name.length, true)
    centralView.setUint16(30, 0, true)
    centralView.setUint16(32, 0, true)
    centralView.setUint16(34, 0, true)
    centralView.setUint16(36, 0, true)
    centralView.setUint32(38, 0, true)
    centralView.setUint32(42, offset, true)
    central.set(name, 46)
    centrals.push(central)
    offset += local.length
  }
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(4, 0, true)
  endView.setUint16(6, 0, true)
  endView.setUint16(8, entries.length, true)
  endView.setUint16(10, entries.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, offset, true)
  endView.setUint16(20, 0, true)
  const total = offset + centralSize + end.length
  const out = new Uint8Array(total)
  let cursor = 0
  for (const local of locals) {
    out.set(local, cursor)
    cursor += local.length
  }
  for (const central of centrals) {
    out.set(central, cursor)
    cursor += central.length
  }
  out.set(end, cursor)
  return out
}

export const MAX_TOTAL_BYTES = 300 * 1024 * 1024

export type UnzipOptions = { validatePath?: (name: string) => void }

export function unzipStore(archive: Uint8Array, options: UnzipOptions = {}): Map<string, Uint8Array> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  let end = -1
  for (let index = archive.length - 22; index >= 0; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) {
      end = index
      break
    }
  }
  if (end < 0) throw new Error('Это не zip-архив')
  const count = view.getUint16(end + 10, true)
  let cursor = view.getUint32(end + 16, true)
  const files = new Map<string, Uint8Array>()
  let total = 0
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Повреждён каталог zip')
    const method = view.getUint16(cursor + 10, true)
    const compressed = view.getUint32(cursor + 20, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extra = view.getUint16(cursor + 30, true)
    const comment = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const name = new TextDecoder().decode(archive.subarray(cursor + 46, cursor + 46 + nameLength))
    cursor += 46 + nameLength + extra + comment
    if (name.endsWith('/')) continue
    if (name !== 'manifest.json') options.validatePath?.(name)
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`Нет локального заголовка для ${name}`)
    const localName = view.getUint16(localOffset + 26, true)
    const localExtra = view.getUint16(localOffset + 28, true)
    const start = localOffset + 30 + localName + localExtra
    if (method !== 0) throw new Error(`Файл ${name} сжат способом, который пакет урока не использует`)
    total += compressed
    if (total > MAX_TOTAL_BYTES) throw new Error(`Пакет больше ${MAX_TOTAL_BYTES >> 20} МБ после распаковки`)
    const bytes = archive.subarray(start, start + compressed)
    if (crc32(bytes) !== view.getUint32(localOffset + 14, true)) throw new Error(`Контрольная сумма ${name} не сходится`)
    if (files.has(name)) throw new Error(`Повтор файла в архиве: ${name}`)
    files.set(name, bytes)
  }
  return files
}

const LOCAL_SIG = 0x04034b50
const CENTRAL_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50
const ZIP64_EOCD_SIG = 0x06064b50
const ZIP64_LOCATOR_SIG = 0x07064b50
const FLAG_ENCRYPTED = 0x0001
const METHOD_STORE = 0
const METHOD_DEFLATE = 8
const UNIX_SYMLINK = 0xa000
const UNIX_FILE_TYPE = 0xf000

export type ZipCatalogEntry = {
  path: string
  flags: number
  method: number
  crc: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
  versionMadeBy: number
  externalAttrs: number
  directory: boolean
  encrypted: boolean
  symlink: boolean
}

export type ReadZipCatalogOptions = {
  maxEntries?: number
}

function findEocd(archive: Uint8Array, view: DataView): number {
  const min = Math.max(0, archive.length - 22 - 0xffff)
  for (let index = archive.length - 22; index >= min; index -= 1) {
    if (view.getUint32(index, true) === EOCD_SIG) return index
  }
  return -1
}

function readZip64Extra(
  extra: Uint8Array,
  uncompressed32: number,
  compressed32: number,
  offset32: number,
): { uncompressedSize: number; compressedSize: number; localOffset: number } {
  let uncompressedSize = uncompressed32
  let compressedSize = compressed32
  let localOffset = offset32
  let cursor = 0
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength)
  while (cursor + 4 <= extra.length) {
    const id = view.getUint16(cursor, true)
    const size = view.getUint16(cursor + 2, true)
    const start = cursor + 4
    const end = start + size
    if (end > extra.length) break
    if (id === 0x0001) {
      let field = start
      if (uncompressed32 === 0xffffffff) {
        if (field + 8 > end) throw new Error('Повреждён zip64 extra')
        uncompressedSize = Number(view.getBigUint64(field, true))
        field += 8
      }
      if (compressed32 === 0xffffffff) {
        if (field + 8 > end) throw new Error('Повреждён zip64 extra')
        compressedSize = Number(view.getBigUint64(field, true))
        field += 8
      }
      if (offset32 === 0xffffffff) {
        if (field + 8 > end) throw new Error('Повреждён zip64 extra')
        localOffset = Number(view.getBigUint64(field, true))
      }
    }
    cursor = end
  }
  return { uncompressedSize, compressedSize, localOffset }
}

function isUnixSymlink(versionMadeBy: number, externalAttrs: number): boolean {
  const os = versionMadeBy >>> 8
  if (os !== 3 && os !== 19) return false
  const mode = externalAttrs >>> 16
  return (mode & UNIX_FILE_TYPE) === UNIX_SYMLINK
}

/** Каталог zip без распаковки содержимого. */
export function readZipCatalog(archive: Uint8Array, options: ReadZipCatalogOptions = {}): ZipCatalogEntry[] {
  if (archive.length < 22) throw new Error('Это не zip-архив')
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const eocd = findEocd(archive, view)
  if (eocd < 0) throw new Error('Это не zip-архив')

  let count = view.getUint16(eocd + 10, true)
  let centralOffset = view.getUint32(eocd + 16, true)
  if (count === 0xffff || centralOffset === 0xffffffff) {
    const locator = eocd - 20
    if (locator < 0 || view.getUint32(locator, true) !== ZIP64_LOCATOR_SIG) {
      throw new Error('Повреждён каталог zip')
    }
    const zip64Eocd = Number(view.getBigUint64(locator + 8, true))
    if (zip64Eocd < 0 || zip64Eocd + 56 > archive.length || view.getUint32(zip64Eocd, true) !== ZIP64_EOCD_SIG) {
      throw new Error('Повреждён каталог zip')
    }
    count = Number(view.getBigUint64(zip64Eocd + 32, true))
    centralOffset = Number(view.getBigUint64(zip64Eocd + 48, true))
  }

  if (options.maxEntries !== undefined && count > options.maxEntries) {
    throw new Error(`В архиве больше ${options.maxEntries} записей`)
  }

  const entries: ZipCatalogEntry[] = []
  let cursor = centralOffset
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > archive.length || view.getUint32(cursor, true) !== CENTRAL_SIG) {
      throw new Error('Повреждён каталог zip')
    }
    const versionMadeBy = view.getUint16(cursor + 4, true)
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const crc = view.getUint32(cursor + 16, true)
    const compressed32 = view.getUint32(cursor + 20, true)
    const uncompressed32 = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const externalAttrs = view.getUint32(cursor + 38, true)
    const offset32 = view.getUint32(cursor + 42, true)
    const nameStart = cursor + 46
    const extraStart = nameStart + nameLength
    const next = extraStart + extraLength + commentLength
    if (next > archive.length) throw new Error('Повреждён каталог zip')
    const path = new TextDecoder().decode(archive.subarray(nameStart, nameStart + nameLength))
    const zip64 = readZip64Extra(archive.subarray(extraStart, extraStart + extraLength), uncompressed32, compressed32, offset32)
    cursor = next
    entries.push({
      path,
      flags,
      method,
      crc,
      compressedSize: zip64.compressedSize,
      uncompressedSize: zip64.uncompressedSize,
      localOffset: zip64.localOffset,
      versionMadeBy,
      externalAttrs,
      directory: path.endsWith('/'),
      encrypted: (flags & FLAG_ENCRYPTED) !== 0,
      symlink: isUnixSymlink(versionMadeBy, externalAttrs),
    })
  }
  return entries
}

export type InflateZipEntryOptions = {
  maxOutputLength: number
}

/** Распаковка одной записи: store или deflate, лимит по фактическим байтам. */
export function inflateZipEntry(
  archive: Uint8Array,
  entry: ZipCatalogEntry,
  options: InflateZipEntryOptions,
): Uint8Array {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  if (entry.localOffset + 30 > archive.length || view.getUint32(entry.localOffset, true) !== LOCAL_SIG) {
    throw new Error(`Нет локального заголовка для ${entry.path}`)
  }
  const localName = view.getUint16(entry.localOffset + 26, true)
  const localExtra = view.getUint16(entry.localOffset + 28, true)
  const start = entry.localOffset + 30 + localName + localExtra
  const compressedSize = entry.compressedSize
  if (start + compressedSize > archive.length) throw new Error(`Обрезанные данные ${entry.path}`)
  const compressed = archive.subarray(start, start + compressedSize)
  const maxOutputLength = Math.max(options.maxOutputLength, 1)
  if (options.maxOutputLength < 0) throw new Error('Некорректный лимит распаковки')

  let bytes: Uint8Array
  if (entry.method === METHOD_STORE) {
    if (compressed.length > maxOutputLength) {
      throw new Error(`Файл ${entry.path} больше допустимого размера после распаковки`)
    }
    bytes = compressed
  } else if (entry.method === METHOD_DEFLATE) {
    try {
      bytes = inflateRawSync(compressed, { maxOutputLength })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/maxOutputLength|too large|больше/i.test(message) || (error instanceof RangeError)) {
        throw new Error(`Файл ${entry.path} больше допустимого размера после распаковки`)
      }
      throw new Error(`Не удалось распаковать ${entry.path}`)
    }
  } else {
    throw new Error(`Файл ${entry.path} сжат неподдерживаемым способом`)
  }

  if (crc32(bytes) !== entry.crc) throw new Error(`Контрольная сумма ${entry.path} не сходится`)
  return bytes
}
