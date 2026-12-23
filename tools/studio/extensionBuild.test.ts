import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe('сборка расширения MV3', () => {
  it('кладёт manifest v3 и скрипты в extension/unpacked', () => {
    const built = spawnSync(process.execPath, ['extension/build.mjs'], {
      cwd: path.resolve('.'),
      encoding: 'utf8',
    })
    expect(built.status, built.stderr || built.stdout).toBe(0)
    const unpacked = path.resolve('extension/unpacked')
    const manifest = JSON.parse(readFileSync(path.join(unpacked, 'manifest.json'), 'utf8')) as {
      manifest_version: number
      permissions: string[]
      background: { service_worker: string }
    }
    expect(manifest.manifest_version).toBe(3)
    expect(manifest.permissions).toEqual(expect.arrayContaining(['tabs', 'scripting', 'storage']))
    expect(manifest.background.service_worker).toBe('background.js')
    for (const file of ['background.js', 'popup.html', 'popup.js', 'recorder.js', 'inpage.js']) {
      expect(existsSync(path.join(unpacked, file)), file).toBe(true)
    }
    const recorder = readFileSync(path.join(unpacked, 'recorder.js'), 'utf8')
    expect(recorder).toContain('trainer-event')
    expect(recorder).toContain('password')
    expect(recorder).not.toContain('__trainerReport')
  })
})
