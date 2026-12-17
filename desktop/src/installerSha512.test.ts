import { mkdtemp, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { InstallerChecksumError, sha512Base64OfFile, verifyInstallerSha512 } from './installerSha512.ts'

describe('verifyInstallerSha512', () => {
  const dirs: string[] = []
  afterEach(async () => {
    const { rm } = await import('node:fs/promises')
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
  })

  it('пропускает совпадающую sha512', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'uic-sha512-'))
    dirs.push(dir)
    const file = path.join(dir, 'setup.exe')
    const content = Buffer.from('fake-installer-bytes')
    await writeFile(file, content)
    const expected = createHash('sha512').update(content).digest('base64')
    await expect(verifyInstallerSha512(file, expected)).resolves.toBeUndefined()
  })

  it('отклоняет несовпадение sha512', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'uic-sha512-bad-'))
    dirs.push(dir)
    const file = path.join(dir, 'setup.exe')
    await writeFile(file, 'other')
    await expect(verifyInstallerSha512(file, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')).rejects.toThrow(
      InstallerChecksumError,
    )
  })

  it('sha512Base64OfFile совпадает с createHash', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'uic-sha512-hash-'))
    dirs.push(dir)
    const file = path.join(dir, 'blob.bin')
    const content = Buffer.from([1, 2, 3, 4])
    await writeFile(file, content)
    const expected = createHash('sha512').update(content).digest('base64')
    await expect(sha512Base64OfFile(file)).resolves.toBe(expected)
  })
})