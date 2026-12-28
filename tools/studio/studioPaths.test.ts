import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyCacheEnv, isInsideOneDrive, parseStudioConfig, resolveConfiguredDataDir, resolveDefaultDataDir, studioBrowserProfileDir } from './studioPaths.ts'

describe('studioPaths', () => {
  it('isInsideOneDrive по переменным и сегменту пути', () => {
    expect(isInsideOneDrive('C:\\Users\\a\\docs', { OneDrive: 'C:\\Users\\a\\OneDrive' }, 'win32')).toBe(false)
    expect(isInsideOneDrive('C:\\Users\\a\\OneDrive\\Documents\\uitrainer', { OneDrive: 'C:\\Users\\a\\OneDrive' }, 'win32')).toBe(true)
    expect(isInsideOneDrive('/Users/a/Documents', { OneDrive: '/Users/a/OneDrive' }, 'darwin')).toBe(false)
    expect(isInsideOneDrive('C:\\Users\\a\\OneDrive - Contoso\\Documents\\uitrainer', {}, 'win32')).toBe(true)
  })

  it('applyCacheEnv не перезаписывает заданные пути', () => {
    const env: NodeJS.ProcessEnv = {
      UITRAINER_MODEL_DIR: '/custom/models',
      PLAYWRIGHT_BROWSERS_PATH: '/custom/browsers',
    }
    const applied = applyCacheEnv({ platform: 'darwin', env, userData: '/user' })
    expect(applied.modelDir).toBe('/custom/models')
    expect(applied.browsersDir).toBe('/custom/browsers')
  })

  it('applyCacheEnv задаёт кэш, если переменных нет', () => {
    const env: NodeJS.ProcessEnv = { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }
    const applied = applyCacheEnv({ platform: 'win32', env, userData: 'C:\\Users\\a\\AppData\\Roaming\\app' })
    expect(applied.modelDir).toBe(path.join('C:\\Users\\a\\AppData\\Local', 'uitrainer', 'models'))
  })

  it('каталог профиля браузера лежит внутри данных студии', () => {
    expect(studioBrowserProfileDir('/data/studio')).toBe(path.join('/data/studio', 'browser-profile'))
    expect(studioBrowserProfileDir('/data/studio')).not.toContain('..')
  })

  it('readConfig читает старый config.json без oneDriveWarningDismissed', () => {
    const parsed = parseStudioConfig({ dataDir: '/data', port: 44731 }, { dataDir: '/def', port: 1 })
    expect(parsed.oneDriveWarningDismissed).toBe(false)
    expect(parsed.dataDir).toBe('/data')
  })

  it('resolveDefaultDataDir кладет данные в userData/data и уважает UITRAINER_DATA_DIR', () => {
    const userData = 'C:\\Users\\a\\AppData\\Roaming\\@uitrainer\\desktop'
    expect(resolveDefaultDataDir({ env: {}, userData })).toBe(path.join(userData, 'data'))
    expect(resolveDefaultDataDir({ env: { UITRAINER_DATA_DIR: 'D:\\CustomData' }, userData })).toBe('D:\\CustomData')
  })

  it('resolveConfiguredDataDir переносит старый Windows Documents\\uitrainer в AppData, но сохраняет кастомную папку', () => {
    const userData = 'C:\\Users\\a\\AppData\\Roaming\\@uitrainer\\desktop'
    const documentsDir = 'C:\\Users\\a\\Documents'
    const legacy = resolveConfiguredDataDir({
      configuredDataDir: path.join(documentsDir, 'uitrainer'),
      documentsDir,
      userData,
      env: {},
      platform: 'win32',
    })
    expect(legacy).toEqual({ dataDir: path.join(userData, 'data'), migrated: true })

    const custom = resolveConfiguredDataDir({
      configuredDataDir: 'D:\\Work\\uitrainer-lessons',
      documentsDir,
      userData,
      env: {},
      platform: 'win32',
    })
    expect(custom).toEqual({ dataDir: 'D:\\Work\\uitrainer-lessons', migrated: false })

    const envWin = resolveConfiguredDataDir({
      configuredDataDir: 'D:\\Work\\uitrainer-lessons',
      documentsDir,
      userData,
      env: { UITRAINER_DATA_DIR: 'E:\\EnvData' },
      platform: 'win32',
    })
    expect(envWin).toEqual({ dataDir: 'E:\\EnvData', migrated: false })
  })
})
