import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startStudio } from './server.ts'
import { studioBrowserProfileDir } from './studioPaths.ts'

const root = await mkdtemp(path.join(tmpdir(), 'ui-profile-'))
const EVIL = path.join(tmpdir(), `uitrainer-evil-profile-${path.basename(root)}`)

describe('постоянный профиль браузера', () => {
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined

  beforeAll(async () => {
    const lessons = path.join(root, 'lessons')
    await mkdir(lessons, { recursive: true })
    await mkdir(EVIL, { recursive: true })
    await writeFile(path.join(EVIL, 'marker.txt'), 'keep')
    const studio = await startStudio({
      port: 0,
      open: false,
      lessonsDir: lessons,
      capturesDir: path.join(root, 'captures'),
    })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin
  })

  afterAll(async () => {
    await close()
    await rm(root, { recursive: true, force: true })
    await rm(EVIL, { recursive: true, force: true })
  })

  function headers(): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, 'Content-Type': 'application/json' }
  }

  it('не принимает путь профиля из запроса', async () => {
    const denied = await fetch(`${base}api/record/start`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        url: 'https://example.com',
        browser: 'chromium',
        profilePath: EVIL,
        persistentProfile: true,
      }),
    })
    expect(denied.status).toBe(400)
    expect(await denied.text()).toContain('профил')
    expect(await readFile(path.join(EVIL, 'marker.txt'), 'utf8')).toBe('keep')
    const settingsDenied = await fetch(`${base}api/settings`, {
      method: 'PUT',
      headers: headers(),
      body: JSON.stringify({ browser: 'chromium', profilePath: EVIL }),
    })
    expect(settingsDenied.status).toBe(400)
    const profile = studioBrowserProfileDir(root)
    expect(profile).toBe(path.join(root, 'browser-profile'))
    expect(path.resolve(profile).startsWith(`${path.resolve(root)}${path.sep}`)).toBe(true)
    expect(profile).not.toBe(EVIL)
  })
})
