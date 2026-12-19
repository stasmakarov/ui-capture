import { crc32 } from '../package/zipStore.ts'

export type TestRarEntry = {
  path: string
  bytes: Uint8Array
  flags?: number
  attr?: number
  extra?: Uint8Array
  directory?: boolean
}

function u16(value: number): Buffer {
  const bytes = Buffer.alloc(2)
  bytes.writeUInt16LE(value, 0)
  return bytes
}

function u32(value: number): Buffer {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(value >>> 0, 0)
  return bytes
}

function concat(parts: Uint8Array[]): Buffer {
  return Buffer.concat(parts)
}

function rar4Header(type: number, flags: number, body: Buffer): Buffer {
  const size = 7 + body.length
  const rest = concat([Buffer.from([type]), u16(flags), u16(size), body])
  return concat([u16(crc32(rest) & 0xffff), rest])
}

export function buildRar4(entries: TestRarEntry[]): Buffer {
  const parts: Uint8Array[] = [Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])]
  parts.push(rar4Header(0x73, 0x0000, concat([u16(0), u32(0)])))
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const data = Buffer.from(entry.bytes)
    const flags = 0x8000 | (entry.flags ?? 0) | (entry.directory ? 0x00e0 : 0)
    const body = concat([
      u32(entry.directory ? 0 : data.length),
      u32(entry.directory ? 0 : data.length),
      Buffer.from([3]),
      u32(crc32(data)),
      u32(0),
      Buffer.from([29, 0x30]),
      u16(name.length),
      u32(entry.attr ?? (entry.directory ? 0x41ed : 0x81a4)),
      name,
    ])
    parts.push(rar4Header(0x74, flags, body))
    if (!entry.directory) parts.push(data)
  }
  parts.push(rar4Header(0x7b, 0x4000, Buffer.alloc(0)))
  return concat(parts)
}

function vint(value: number): Buffer {
  const out: number[] = []
  let current = value >>> 0
  while (current >= 0x80) {
    out.push((current & 0x7f) | 0x80)
    current >>>= 7
  }
  out.push(current)
  return Buffer.from(out)
}

function rar5Block(type: number, flags: number, extra: Buffer, data: Buffer, body: Buffer): Buffer {
  const parts = [vint(type), vint(flags)]
  if ((flags & 0x0001) !== 0) parts.push(vint(extra.length))
  if ((flags & 0x0002) !== 0) parts.push(vint(data.length))
  parts.push(body)
  if ((flags & 0x0001) !== 0) parts.push(extra)
  const content = concat(parts)
  const size = vint(content.length)
  const crcRegion = concat([size, content])
  return concat([u32(crc32(crcRegion)), crcRegion, (flags & 0x0002) !== 0 ? data : Buffer.alloc(0)])
}

export function rar5ExtraRecord(type: number, payload: Buffer): Buffer {
  const body = concat([vint(type), payload])
  return concat([vint(body.length), body])
}

export function buildRar5(entries: TestRarEntry[]): Buffer {
  const parts: Uint8Array[] = [Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])]
  parts.push(rar5Block(1, 0, Buffer.alloc(0), Buffer.alloc(0), vint(0)))
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const data = Buffer.from(entry.bytes)
    const extra = Buffer.from(entry.extra ?? [])
    const flags = (entry.directory ? 0 : 0x0002) | (extra.length > 0 ? 0x0001 : 0)
    const fileFlags = 0x0006 | (entry.directory ? 0x0001 : 0)
    const body = concat([
      vint(fileFlags),
      vint(entry.directory ? 0 : data.length),
      vint(entry.attr ?? (entry.directory ? 0x10 : 0x20)),
      u32(1_700_000_000),
      u32(crc32(data)),
      vint(0),
      vint(1),
      vint(name.length),
      name,
    ])
    parts.push(rar5Block(2, flags, extra, entry.directory ? Buffer.alloc(0) : data, body))
  }
  parts.push(rar5Block(5, 0, Buffer.alloc(0), Buffer.alloc(0), vint(0)))
  return concat(parts)
}

export function rar5EncryptedExtra(): Buffer {
  return rar5ExtraRecord(0x01, concat([vint(0), vint(0), Buffer.alloc(16)]))
}

export function rar5SymlinkExtra(target: string): Buffer {
  const name = Buffer.from(target, 'utf8')
  return rar5ExtraRecord(0x05, concat([vint(0x0001), vint(0), vint(name.length), name]))
}
