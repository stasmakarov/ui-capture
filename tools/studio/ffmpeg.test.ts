import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bundledFfmpegSearchDirs, resolveFfmpegBinary } from './ffmpeg.ts'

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

describe('поиск bundled ffmpeg/ffprobe', () => {
  it('включает resources/ffmpeg упакованного Electron и desktop/ffmpeg', () => {
    const resourcesPath = path.join('/opt', 'uitrainer', 'resources')
    const dirs = bundledFfmpegSearchDirs({
      env: { UITRAINER_FFMPEG_DIR: '/custom/ffmpeg' },
      resourcesPath,
      execPath: path.join('/opt', 'uitrainer', 'uitrainer Studio.exe'),
      moduleDir: path.join('/repo', 'desktop', 'dist'),
    })
    expect(dirs[0]).toBe('/custom/ffmpeg')
    expect(dirs).toContain(path.join(resourcesPath, 'ffmpeg'))
    expect(dirs).toContain(path.join('/repo', 'desktop', 'ffmpeg'))
  })

  it('находит bundled ffmpeg и ffprobe в resourcesPath раньше PATH', async () => {
    const root = await tempDir('ui-ffmpeg-bundled-')
    const bundled = path.join(root, 'resources', 'ffmpeg')
    const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    const ffprobeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
    const ffmpegPath = await writeFakeBinary(bundled, ffmpegName)
    const ffprobePath = await writeFakeBinary(bundled, ffprobeName)

    const ffmpeg = await resolveFfmpegBinary('ffmpeg', {
      env: { PATH: '' },
      resourcesPath: path.join(root, 'resources'),
      execPath: path.join(root, 'app', 'studio'),
      moduleDir: path.join(root, 'src'),
      bundledDirs: undefined,
    })
    const ffprobe = await resolveFfmpegBinary('ffprobe', {
      env: { PATH: '' },
      resourcesPath: path.join(root, 'resources'),
      execPath: path.join(root, 'app', 'studio'),
      moduleDir: path.join(root, 'src'),
    })

    expect(ffmpeg).toEqual({ path: ffmpegPath, source: 'bundled' })
    expect(ffprobe).toEqual({ path: ffprobePath, source: 'bundled' })
  })

  it('находит bundled бинарники в каталоге desktop/ffmpeg относительно dist', async () => {
    const root = await tempDir('ui-ffmpeg-desktop-')
    const desktopFfmpeg = path.join(root, 'desktop', 'ffmpeg')
    const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    const ffprobeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
    const ffmpegPath = await writeFakeBinary(desktopFfmpeg, ffmpegName)
    await writeFakeBinary(desktopFfmpeg, ffprobeName)

    const resolved = await resolveFfmpegBinary('ffmpeg', {
      env: { PATH: '' },
      resourcesPath: null,
      execPath: path.join(root, 'node'),
      moduleDir: path.join(root, 'desktop', 'dist'),
    })
    expect(resolved).toEqual({ path: ffmpegPath, source: 'bundled' })
  })

  it('читает каталог из UITRAINER_FFMPEG_DIR', async () => {
    const root = await tempDir('ui-ffmpeg-envdir-')
    const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    const ffmpegPath = await writeFakeBinary(root, ffmpegName)
    const resolved = await resolveFfmpegBinary('ffmpeg', {
      env: { PATH: '', UITRAINER_FFMPEG_DIR: root },
      resourcesPath: null,
      execPath: path.join(root, 'missing', 'studio'),
      moduleDir: path.join(root, 'missing'),
    })
    expect(resolved).toEqual({ path: ffmpegPath, source: 'bundled' })
  })
})
