import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildYtdlpDownloadArgs,
  bundledYtdlpSearchDirs,
  mapYtdlpFailure,
  parseYtdlpProgress,
  resolveYtdlpBinary,
} from './ytdlp.ts'

const temps: string[] = []

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

async function writeFakeBinary(dir: string, name: string): Promise<string> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await writeFile(file, 'fake-binary')
  if (process.platform !== 'win32') await chmod(file, 0o755)
  return file
}

describe('поиск yt-dlp', () => {
  it('включает resources/ytdlp упакованного Electron и desktop/ytdlp', () => {
    const resourcesPath = path.join('/opt', 'uitrainer', 'resources')
    const dirs = bundledYtdlpSearchDirs({
      env: { UITRAINER_YTDLP_DIR: '/custom/ytdlp' },
      resourcesPath,
      execPath: path.join('/opt', 'uitrainer', 'uitrainer Studio.exe'),
      moduleDir: path.join('/repo', 'desktop', 'dist'),
    })
    expect(dirs[0]).toBe('/custom/ytdlp')
    expect(dirs).toContain(path.join(resourcesPath, 'ytdlp'))
    expect(dirs).toContain(path.join('/repo', 'desktop', 'ytdlp'))
  })

  it('находит bundled yt-dlp раньше PATH', async () => {
    const root = await tempDir('ui-ytdlp-bundled-')
    const bundled = path.join(root, 'resources', 'ytdlp')
    const name = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
    const binary = await writeFakeBinary(bundled, name)
    const resolved = await resolveYtdlpBinary({
      env: { PATH: '' },
      resourcesPath: path.join(root, 'resources'),
      execPath: path.join(root, 'app', 'studio'),
      moduleDir: path.join(root, 'src'),
    })
    expect(resolved).toEqual({ path: binary, source: 'bundled' })
  })

  it('читает путь из UITRAINER_YTDLP_PATH', async () => {
    const root = await tempDir('ui-ytdlp-env-')
    const name = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
    const binary = await writeFakeBinary(root, name)
    const resolved = await resolveYtdlpBinary({
      env: { PATH: '', UITRAINER_YTDLP_PATH: binary },
      resourcesPath: null,
      execPath: path.join(root, 'missing', 'studio'),
      moduleDir: path.join(root, 'missing'),
    })
    expect(resolved).toEqual({ path: binary, source: 'env' })
  })
})

describe('аргументы и ошибки yt-dlp', () => {
  it('ограничивает качество 1080p и собирает mp4', () => {
    const args = buildYtdlpDownloadArgs({
      url: 'https://youtu.be/demo',
      outputTemplate: '/tmp/source.%(ext)s',
      ffmpegDir: '/opt/ffmpeg',
    })
    expect(args).toContain('--no-playlist')
    expect(args).toContain('--merge-output-format')
    expect(args.join(' ')).toContain('height<=1080')
    expect(args).toContain('--ffmpeg-location')
    expect(args.at(-1)).toBe('https://youtu.be/demo')
  })

  it('разбирает прогресс и русские ошибки', () => {
    expect(parseYtdlpProgress('[download]  42.5% of 10.00MiB')).toBe(42.5)
    expect(mapYtdlpFailure('ERROR: Private video', 1).message).toMatch(/закрыто/)
    expect(mapYtdlpFailure('The uploader has not made this video available in your country', 1).message).toMatch(/регионе/)
    expect(mapYtdlpFailure('ERROR: Video unavailable', 1).message).toMatch(/недоступно/)
  })
})
