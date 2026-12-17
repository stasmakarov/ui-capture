import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export class InstallerChecksumError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InstallerChecksumError'
  }
}

export async function sha512Base64OfFile(filePath: string): Promise<string> {
  const bytes = await readFile(filePath)
  return createHash('sha512').update(bytes).digest('base64')
}

export async function verifyInstallerSha512(filePath: string, expectedBase64: string): Promise<void> {
  const expected = expectedBase64.trim()
  if (!expected) {
    throw new InstallerChecksumError('В метаданных обновления нет контрольной суммы sha512.')
  }
  const actual = await sha512Base64OfFile(filePath)
  if (actual !== expected) {
    throw new InstallerChecksumError(
      'Контрольная сумма установщика не совпадает с фидом обновлений (sha512). Установка отменена.',
    )
  }
}