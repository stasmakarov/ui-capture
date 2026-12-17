import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  normalizeHttpsUpdateFeedUrl,
  readFeedUrlFromAppUpdateYml,
  resolveUpdateFeedUrl,
  UpdateFeedConfigError,
} from './updateFeed.ts'

describe('normalizeHttpsUpdateFeedUrl', () => {
  it('принимает HTTPS и убирает хвостовой слэш', () => {
    expect(normalizeHttpsUpdateFeedUrl('https://example.com/api/studio/releases/win/')).toBe(
      'https://example.com/api/studio/releases/win',
    )
  })

  it('отклоняет HTTP', () => {
    expect(() => normalizeHttpsUpdateFeedUrl('http://example.com/api/studio/releases/win')).toThrow(UpdateFeedConfigError)
    expect(() => normalizeHttpsUpdateFeedUrl('http://example.com/api/studio/releases/win')).toThrow(/HTTPS/)
  })

  it('отклоняет пустой URL', () => {
    expect(() => normalizeHttpsUpdateFeedUrl('')).toThrow(UpdateFeedConfigError)
  })

  it('отклоняет некорректный URL', () => {
    expect(() => normalizeHttpsUpdateFeedUrl('not-a-url')).toThrow(/Некорректный/)
  })
})

describe('resolveUpdateFeedUrl', () => {
  it('берёт URL из build-time конфигурации', async () => {
    const url = await resolveUpdateFeedUrl({
      buildTimeUrl: 'https://platform.test/api/studio/releases/win',
      isPackaged: true,
      resourcesPath: '/unused',
    })
    expect(url).toBe('https://platform.test/api/studio/releases/win')
  })

  it('читает HTTPS url из app-update.yml, если build-time пуст', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'uic-update-yml-'))
    await writeFile(
      path.join(dir, 'app-update.yml'),
      'provider: generic\nurl: https://cdn.example.com/win\nupdaterCacheDirName: uitrainer-studio-updater\n',
      'utf8',
    )
    const url = await resolveUpdateFeedUrl({
      buildTimeUrl: '',
      isPackaged: true,
      resourcesPath: dir,
    })
    expect(url).toBe('https://cdn.example.com/win')
  })

  it('не использует HTTP из app-update.yml', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'uic-update-yml-http-'))
    await writeFile(path.join(dir, 'app-update.yml'), 'url: http://evil.test/win\n', 'utf8')
    await expect(
      resolveUpdateFeedUrl({ buildTimeUrl: '', isPackaged: true, resourcesPath: dir }),
    ).rejects.toThrow(/HTTPS/)
  })
})

describe('readFeedUrlFromAppUpdateYml', () => {
  const dirs: string[] = []
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((d) => import('node:fs/promises').then(({ rm }) => rm(d, { recursive: true, force: true }))))
  })

  it('возвращает null, если файла нет', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'uic-no-yml-'))
    dirs.push(dir)
    await expect(readFeedUrlFromAppUpdateYml(dir)).resolves.toBeNull()
  })
})