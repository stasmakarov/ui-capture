import {
  commonArchiveRootPrefix,
  decodeIndexFileBytes,
  isRootIndexPath,
  normalizeOrderPath,
  orderByIndexFile,
} from '../../shared/screenshotOrder.ts'
import { detectRarKind, extractRarEntries, listRarEntries } from '../../shared/rarExtract.ts'
import {
  MAX_ARCHIVE_ENTRIES,
  MAX_COMPRESSION_RATIO,
  MAX_LESSON_IMAGE_BYTES,
  MAX_SCREENSHOT_FILE_BYTES,
  inspectClientImage,
  isIndexFileName,
  previewShotFromFile,
  skipReasonForImportPath,
  type PreparedImport,
  type ScreenshotSkip,
} from './screenshotStudio.ts'
import { loadBrowserUnrarWasm } from './unrarWasm.ts'

const LOCAL_SIG = 0x04034b50
const CENTRAL_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50
const FLAG_ENCRYPTED = 0x0001
const METHOD_STORE = 0
const METHOD_DEFLATE = 8

type ZipCatalogEntry = {
  path: string
  flags: number
  method: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
  directory: boolean
  encrypted: boolean
}

function findEocd(archive: Uint8Array, view: DataView): number {
  const min = Math.max(0, archive.length - 22 - 0xffff)
  for (let index = archive.length - 22; index >= min; index -= 1) {
    if (view.getUint32(index, true) === EOCD_SIG) return index
  }
  return -1
}

function readZipCatalog(archive: Uint8Array): ZipCatalogEntry[] {
  if (archive.length < 22) throw new Error('Это не zip-архив')
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const eocd = findEocd(archive, view)
  if (eocd < 0) throw new Error('Это не zip-архив')
  const count = view.getUint16(eocd + 10, true)
  if (count > MAX_ARCHIVE_ENTRIES) throw new Error(`В архиве больше ${MAX_ARCHIVE_ENTRIES} записей`)
  let cursor = view.getUint32(eocd + 16, true)
  const entries: ZipCatalogEntry[] = []
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > archive.length || view.getUint32(cursor, true) !== CENTRAL_SIG) {
      throw new Error('Повреждён каталог zip')
    }
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const nameStart = cursor + 46
    const next = nameStart + nameLength + extraLength + commentLength
    if (next > archive.length) throw new Error('Повреждён каталог zip')
    const path = new TextDecoder().decode(archive.subarray(nameStart, nameStart + nameLength))
    cursor = next
    entries.push({
      path,
      flags,
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
      directory: path.endsWith('/'),
      encrypted: (flags & FLAG_ENCRYPTED) !== 0,
    })
  }
  return entries
}

async function inflateRaw(data: Uint8Array, maxOutputLength: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Браузер не умеет распаковывать zip')
  }
  const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxOutputLength) {
      await reader.cancel()
      throw new Error('Файл больше допустимого размера после распаковки')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function inflateEntry(archive: Uint8Array, entry: ZipCatalogEntry): Promise<Uint8Array> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  if (entry.localOffset + 30 > archive.length || view.getUint32(entry.localOffset, true) !== LOCAL_SIG) {
    throw new Error(`Нет локального заголовка для ${entry.path}`)
  }
  const localName = view.getUint16(entry.localOffset + 26, true)
  const localExtra = view.getUint16(entry.localOffset + 28, true)
  const start = entry.localOffset + 30 + localName + localExtra
  if (start + entry.compressedSize > archive.length) throw new Error(`Обрезанные данные ${entry.path}`)
  const compressed = archive.subarray(start, start + entry.compressedSize)
  if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO) {
    throw new Error('Слишком высокий коэффициент сжатия')
  }
  if (entry.method === METHOD_STORE) {
    if (compressed.length > MAX_SCREENSHOT_FILE_BYTES) {
      throw new Error(`Файл ${entry.path} больше допустимого размера после распаковки`)
    }
    return compressed
  }
  if (entry.method === METHOD_DEFLATE) {
    return inflateRaw(compressed, MAX_SCREENSHOT_FILE_BYTES)
  }
  throw new Error(`Файл ${entry.path} сжат неподдерживаемым способом`)
}

function assertSafePreviewPath(raw: string): string {
  if (!raw || raw.includes('\0')) throw new Error('Некорректный путь в импорте')
  if (raw.includes('\\')) throw new Error('Недопустимый путь в архиве')
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) throw new Error('Абсолютный путь в архиве запрещён')
  const parts = raw.split('/')
  if (parts.some((part) => part === '..')) throw new Error('Путь с .. в архиве запрещён')
  return raw
}

async function finishPreview(
  archive: File,
  images: { path: string; file: File }[],
  skipped: ScreenshotSkip[],
  indexCandidates: Map<string, string>,
  rootPrefix: string,
): Promise<PreparedImport> {
  const rootIndexPath = rootPrefix ? `${rootPrefix}/index.txt` : 'index.txt'
  const indexText = [...indexCandidates.entries()].find(([candidate]) => (
    candidate.toLowerCase() === rootIndexPath.toLowerCase()
  ))?.[1] ?? null

  if (images.length === 0) throw new Error('В архиве нет PNG/JPG')
  const ordered = orderByIndexFile(images, (item) => item.path, indexText, rootPrefix)
  const shots = []
  for (const item of ordered.ordered) {
    shots.push(await previewShotFromFile(item.file, item.path))
  }
  return {
    shots,
    skipped,
    warnings: ordered.warnings,
    source: { kind: 'zip', archive },
  }
}

async function prepareRarImport(archive: File, bytes: Uint8Array): Promise<PreparedImport> {
  const wasmBinary = await loadBrowserUnrarWasm()
  const catalog = await listRarEntries(bytes, wasmBinary)
  if (catalog.length > MAX_ARCHIVE_ENTRIES) throw new Error(`В архиве больше ${MAX_ARCHIVE_ENTRIES} записей`)
  const skipped: ScreenshotSkip[] = []
  const images: { path: string; file: File }[] = []
  const indexCandidates = new Map<string, string>()
  const seenPaths: string[] = []
  let unpackedTotal = 0

  for (const entry of catalog) {
    if (entry.directory) continue
    seenPaths.push(assertSafePreviewPath(entry.path.replace(/\\/g, '/')))
  }
  const rootPrefix = commonArchiveRootPrefix(seenPaths)
  const extracted = await extractRarEntries(
    bytes,
    wasmBinary,
    (entry) => !entry.directory && !entry.encrypted && !entry.symlink,
  )

  for (const entry of extracted) {
    if (entry.directory) continue
    const safePath = normalizeOrderPath(entry.path.replace(/\\/g, '/'))
    if (entry.encrypted) {
      skipped.push({ path: safePath, reason: 'зашифрованная запись' })
      continue
    }
    if (entry.symlink) {
      skipped.push({ path: safePath, reason: 'симлинк' })
      continue
    }
    if (entry.bytes === null) throw new Error('Повреждён rar-архив')
    const unpacked = entry.bytes
    if (entry.packSize <= 0 && unpacked.byteLength > 0) throw new Error('Слишком высокий коэффициент сжатия')
    if (entry.packSize > 0 && unpacked.byteLength / entry.packSize > MAX_COMPRESSION_RATIO) {
      throw new Error('Слишком высокий коэффициент сжатия')
    }
    unpackedTotal += unpacked.byteLength
    if (unpacked.byteLength > MAX_SCREENSHOT_FILE_BYTES) throw new Error(`Файл ${safePath} больше допустимого размера после распаковки`)
    if (unpackedTotal > MAX_LESSON_IMAGE_BYTES) throw new Error('Суммарный размер скриншотов урока слишком большой')
    const junk = skipReasonForImportPath(safePath)
    if (junk) {
      skipped.push({ path: safePath, reason: junk })
      continue
    }
    if (isIndexFileName(safePath)) {
      if (isRootIndexPath(safePath, rootPrefix)) indexCandidates.set(safePath, decodeIndexFileBytes(unpacked))
      continue
    }
    try {
      inspectClientImage(unpacked)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'не PNG/JPEG'
      skipped.push({ path: safePath, reason: reason === 'Поддерживаются только PNG и JPEG' ? 'не PNG/JPEG' : reason })
      continue
    }
    const name = safePath.split('/').pop() || 'shot.png'
    const type = unpacked[0] === 0x89 ? 'image/png' : 'image/jpeg'
    images.push({ path: safePath, file: new File([new Uint8Array(unpacked)], name, { type }) })
  }

  return finishPreview(archive, images, skipped, indexCandidates, rootPrefix)
}

export async function prepareArchiveImport(archive: File): Promise<PreparedImport> {
  const bytes = new Uint8Array(await archive.arrayBuffer())
  if (detectRarKind(bytes)) return prepareRarImport(archive, bytes)
  return prepareZipImport(archive)
}

export async function prepareZipImport(archive: File): Promise<PreparedImport> {
  const bytes = new Uint8Array(await archive.arrayBuffer())
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('Это не zip- или rar-архив')
  }
  const catalog = readZipCatalog(bytes)
  const skipped: ScreenshotSkip[] = []
  const images: { path: string; file: File }[] = []
  const indexCandidates = new Map<string, string>()
  const seenPaths: string[] = []
  let unpackedTotal = 0

  for (const entry of catalog) {
    if (entry.directory) continue
    seenPaths.push(assertSafePreviewPath(entry.path.replace(/\\/g, '/')))
  }
  const rootPrefix = commonArchiveRootPrefix(seenPaths)

  for (const entry of catalog) {
    if (entry.directory) continue
    const safePath = normalizeOrderPath(entry.path)
    if (entry.encrypted) {
      skipped.push({ path: safePath, reason: 'зашифрованная запись' })
      continue
    }
    const unpacked = await inflateEntry(bytes, entry)
    unpackedTotal += unpacked.byteLength
    if (unpackedTotal > MAX_LESSON_IMAGE_BYTES) throw new Error('Суммарный размер скриншотов урока слишком большой')
    const junk = skipReasonForImportPath(safePath)
    if (junk) {
      skipped.push({ path: safePath, reason: junk })
      continue
    }
    if (isIndexFileName(safePath)) {
      if (isRootIndexPath(safePath, rootPrefix)) indexCandidates.set(safePath, decodeIndexFileBytes(unpacked))
      continue
    }
    try {
      inspectClientImage(unpacked)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'не PNG/JPEG'
      skipped.push({ path: safePath, reason: reason === 'Поддерживаются только PNG и JPEG' ? 'не PNG/JPEG' : reason })
      continue
    }
    const name = safePath.split('/').pop() || 'shot.png'
    const type = unpacked[0] === 0x89 ? 'image/png' : 'image/jpeg'
    images.push({ path: safePath, file: new File([new Uint8Array(unpacked)], name, { type }) })
  }

  return finishPreview(archive, images, skipped, indexCandidates, rootPrefix)
}
