import { createExtractorFromData, type FileHeader } from 'node-unrar-js'

export const RAR4_MAGIC = Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])
export const RAR5_MAGIC = Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])

export type RarKind = 'rar4' | 'rar5'

export type RarCatalogEntry = {
  path: string
  directory: boolean
  encrypted: boolean
  symlink: boolean
  packSize: number
  unpSize: number
}

export type RarExtractedEntry = RarCatalogEntry & {
  bytes: Uint8Array | null
}

function startsWith(bytes: Uint8Array, magic: Uint8Array): boolean {
  if (bytes.length < magic.length) return false
  for (let index = 0; index < magic.length; index += 1) {
    if (bytes[index] !== magic[index]) return false
  }
  return true
}

export function detectRarKind(bytes: Uint8Array): RarKind | null {
  if (startsWith(bytes, RAR5_MAGIC)) return 'rar5'
  if (startsWith(bytes, RAR4_MAGIC)) return 'rar4'
  return null
}

function readU16(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8)
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16) | (bytes[offset + 3]! << 24)) >>> 0
}

function readVint(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0
  let shift = 0
  let cursor = offset
  for (let i = 0; i < 10; i += 1) {
    if (cursor >= bytes.length) throw new Error('Повреждён rar-архив')
    const byte = bytes[cursor]!
    cursor += 1
    value |= (byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return { value: value >>> 0, next: cursor }
    shift += 7
  }
  throw new Error('Повреждён rar-архив')
}

function unixSymlinkAttr(attr: number): boolean {
  return (attr & 0xf000) === 0xa000
}

function scanRar4Meta(bytes: Uint8Array): Omit<RarCatalogEntry, 'path' | 'unpSize'>[] {
  const entries: Omit<RarCatalogEntry, 'path' | 'unpSize'>[] = []
  let offset = 7
  while (offset + 7 <= bytes.length) {
    const type = bytes[offset + 2]!
    const flags = readU16(bytes, offset + 3)
    const size = readU16(bytes, offset + 5)
    if (size < 7 || offset + size > bytes.length) throw new Error('Повреждён rar-архив')
    const addSize = (flags & 0x8000) !== 0 ? readU32(bytes, offset + 7) : 0
    if (type === 0x73 && (flags & 0x0080) !== 0) {
      throw new Error('Зашифрованный rar-архив не поддерживается')
    }
    if (type === 0x74) {
      if (offset + 32 > bytes.length) throw new Error('Повреждён rar-архив')
      const hostOs = bytes[offset + 15]!
      const attr = readU32(bytes, offset + 28)
      entries.push({
        directory: (flags & 0x00e0) === 0x00e0,
        encrypted: (flags & 0x0004) !== 0,
        symlink: hostOs === 3 && unixSymlinkAttr(attr),
        packSize: addSize,
      })
    }
    const next = offset + size + addSize
    if (next <= offset) throw new Error('Повреждён rar-архив')
    offset = next
    if (type === 0x7b) break
  }
  return entries
}

function scanRar5Extra(bytes: Uint8Array, start: number, end: number): { encrypted: boolean; symlink: boolean } {
  let offset = start
  let encrypted = false
  let symlink = false
  while (offset < end) {
    const size = readVint(bytes, offset)
    const recordStart = size.next
    const recordEnd = recordStart + size.value
    if (size.value <= 0 || recordEnd > end) throw new Error('Повреждён rar-архив')
    const type = readVint(bytes, recordStart)
    if (type.value === 0x01) encrypted = true
    if (type.value === 0x05) {
      const redir = readVint(bytes, type.next)
      if (redir.value === 0x0001 || redir.value === 0x0002 || redir.value === 0x0003) symlink = true
    }
    offset = recordEnd
  }
  return { encrypted, symlink }
}

function scanRar5Meta(bytes: Uint8Array): Omit<RarCatalogEntry, 'path' | 'unpSize'>[] {
  const entries: Omit<RarCatalogEntry, 'path' | 'unpSize'>[] = []
  let offset = 8
  while (offset + 5 <= bytes.length) {
    const headerSize = readVint(bytes, offset + 4)
    const headerStart = headerSize.next
    const headerEnd = headerStart + headerSize.value
    if (headerSize.value <= 0 || headerEnd > bytes.length) throw new Error('Повреждён rar-архив')
    const type = readVint(bytes, headerStart)
    const flags = readVint(bytes, type.next)
    let cursor = flags.next
    let extraSize = 0
    let dataSize = 0
    if ((flags.value & 0x0001) !== 0) {
      const extra = readVint(bytes, cursor)
      extraSize = extra.value
      cursor = extra.next
    }
    if ((flags.value & 0x0002) !== 0) {
      const data = readVint(bytes, cursor)
      dataSize = data.value
      cursor = data.next
    }
    if (type.value === 4) throw new Error('Зашифрованный rar-архив не поддерживается')
    if (type.value === 2) {
      const fileFlags = readVint(bytes, cursor)
      cursor = fileFlags.next
      const unpSize = readVint(bytes, cursor)
      cursor = unpSize.next
      const attr = readVint(bytes, cursor)
      cursor = attr.next
      if ((fileFlags.value & 0x0002) !== 0) cursor += 4
      if ((fileFlags.value & 0x0004) !== 0) cursor += 4
      const compression = readVint(bytes, cursor)
      cursor = compression.next
      const hostOs = readVint(bytes, cursor)
      cursor = hostOs.next
      const nameLen = readVint(bytes, cursor)
      cursor = nameLen.next + nameLen.value
      const extraStart = headerEnd - extraSize
      if (cursor > extraStart) throw new Error('Повреждён rar-архив')
      const extra = extraSize > 0 ? scanRar5Extra(bytes, extraStart, headerEnd) : { encrypted: false, symlink: false }
      entries.push({
        directory: (fileFlags.value & 0x0001) !== 0,
        encrypted: extra.encrypted,
        symlink: extra.symlink || (hostOs.value === 1 && unixSymlinkAttr(attr.value)),
        packSize: dataSize,
      })
    }
    const next = headerEnd + dataSize
    if (next <= offset) throw new Error('Повреждён rar-архив')
    offset = next
    if (type.value === 5) break
  }
  return entries
}

export function scanRarCatalogMeta(bytes: Uint8Array): Omit<RarCatalogEntry, 'path' | 'unpSize'>[] {
  const kind = detectRarKind(bytes)
  if (kind === 'rar5') return scanRar5Meta(bytes)
  if (kind === 'rar4') return scanRar4Meta(bytes)
  throw new Error('Это не rar-архив')
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

function rarError(error: unknown): never {
  if (error instanceof Error && /Повреждён|Зашифрованный|не rar|не zip/i.test(error.message)) throw error
  const reason = error && typeof error === 'object' && 'reason' in error ? String((error as { reason: unknown }).reason) : ''
  if (reason === 'ERAR_MISSING_PASSWORD' || reason === 'ERAR_BAD_PASSWORD') {
    throw new Error('Зашифрованный rar-архив не поддерживается')
  }
  throw new Error('Повреждён rar-архив')
}

function headerPath(header: FileHeader): string {
  return header.name.replace(/\\/g, '/')
}

export async function listRarEntries(bytes: Uint8Array, wasmBinary?: ArrayBuffer): Promise<RarCatalogEntry[]> {
  try {
    const extractor = await createExtractorFromData({
      data: toArrayBuffer(bytes),
      wasmBinary,
    })
    const listed = extractor.getFileList()
    if (listed.arcHeader.flags.headerEncrypted) {
      throw new Error('Зашифрованный rar-архив не поддерживается')
    }
    const headers = [...listed.fileHeaders]
    const meta = scanRarCatalogMeta(bytes)
    return headers.map((header, index) => {
      const extra = meta[index]
      return {
        path: headerPath(header),
        directory: header.flags.directory || extra?.directory === true,
        encrypted: header.flags.encrypted || extra?.encrypted === true,
        symlink: extra?.symlink === true,
        packSize: header.packSize,
        unpSize: header.unpSize,
      }
    })
  } catch (error) {
    rarError(error)
  }
}

export async function extractRarEntries(
  bytes: Uint8Array,
  wasmBinary: ArrayBuffer | undefined,
  shouldExtract: (entry: RarCatalogEntry, index: number) => boolean,
): Promise<RarExtractedEntry[]> {
  const catalog = await listRarEntries(bytes, wasmBinary)
  try {
    const extractor = await createExtractorFromData({
      data: toArrayBuffer(bytes),
      wasmBinary,
    })
    let filterIndex = 0
    const extracted = extractor.extract({
      files: () => {
        const index = filterIndex
        filterIndex += 1
        const entry = catalog[index]
        return entry ? shouldExtract(entry, index) : false
      },
    })
    const files = [...extracted.files]
    let extractedIndex = 0
    return catalog.map((entry, index) => {
      if (!shouldExtract(entry, index) || entry.directory) return { ...entry, bytes: null }
      const file = files[extractedIndex]
      extractedIndex += 1
      return { ...entry, bytes: file?.extraction ?? null }
    })
  } catch (error) {
    rarError(error)
  }
}
