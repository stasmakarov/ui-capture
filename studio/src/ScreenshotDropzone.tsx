import { useRef, useState, type DragEvent } from 'react'
import {
  MAX_SCREENS_PER_LESSON,
  mergePreviewShots,
  prepareFolderImport,
  prepareLooseFiles,
  readDroppedEntries,
  revokeShotUrls,
  type ImportSource,
  type PreviewShot,
  type ScreenshotImportReport,
} from './screenshotStudio.ts'
import { prepareArchiveImport } from './screenshotZipPreview.ts'
import { ScreenshotFilmstrip } from './ScreenshotFilmstrip.tsx'
import { ScreenshotImportReportView } from './ScreenshotImportReport.tsx'

export function ScreenshotDropzone({
  shots,
  source,
  report,
  disabled,
  onChange,
}: {
  shots: PreviewShot[]
  source: ImportSource
  report: ScreenshotImportReport | null
  disabled?: boolean
  onChange: (next: { shots: PreviewShot[]; source: ImportSource; report: ScreenshotImportReport | null; orderDirty: boolean }) => void
}) {
  const filesRef = useRef<HTMLInputElement | null>(null)
  const folderRef = useRef<HTMLInputElement | null>(null)
  const zipRef = useRef<HTMLInputElement | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState('')

  async function applyPrepared(
    prepared: { shots: PreviewShot[]; skipped: ScreenshotImportReport['skipped']; warnings: ScreenshotImportReport['warnings']; source: ImportSource },
    replace: boolean,
  ) {
    if (replace) revokeShotUrls(shots)
    const nextShots = replace ? prepared.shots : mergePreviewShots(shots, prepared.shots)
    if (nextShots.length > MAX_SCREENS_PER_LESSON) {
      throw new Error(`В уроке не больше ${MAX_SCREENS_PER_LESSON} скриншотов`)
    }
    onChange({
      shots: nextShots,
      source: replace ? prepared.source : { kind: 'files' },
      report: {
        imported: prepared.shots.length,
        skipped: prepared.skipped,
        warnings: prepared.warnings,
      },
      orderDirty: !replace,
    })
  }

  async function takeLoose(files: File[], replace: boolean) {
    setError('')
    try {
      await applyPrepared(await prepareLooseFiles(files), replace)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось прочитать файлы')
    }
  }

  async function takeFolder(files: File[]) {
    setError('')
    try {
      await applyPrepared(await prepareFolderImport(files), true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось прочитать папку')
    }
  }

  async function takeArchive(file: File) {
    setError('')
    try {
      await applyPrepared(await prepareArchiveImport(file), true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось прочитать архив')
    }
  }

  async function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragOver(false)
    if (disabled) return
    const dropped = await readDroppedEntries(event.dataTransfer)
    if (dropped.fromFolder) await takeFolder(dropped.files)
    else if (dropped.files.length === 1 && /\.(?:zip|rar)$/i.test(dropped.files[0]!.name)) await takeArchive(dropped.files[0]!)
    else await takeLoose(dropped.files, shots.length === 0)
  }

  return (
    <div className="shot-drop">
      <div
        className={dragOver ? 'shot-dropzone over' : 'shot-dropzone'}
        onDragOver={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => void onDrop(event)}
      >
        <p>Перетащите PNG/JPG, папку или архив ZIP/RAR</p>
        <div className="row">
          <button type="button" className="primary" disabled={disabled} onClick={() => filesRef.current?.click()}>Выбрать скриншоты</button>
          <button type="button" className="tertiary" disabled={disabled} onClick={() => folderRef.current?.click()}>Выбрать папку</button>
          <button type="button" className="tertiary" disabled={disabled} onClick={() => zipRef.current?.click()}>Загрузить архив (ZIP/RAR)</button>
        </div>
        <input
          ref={filesRef}
          type="file"
          accept="image/png,image/jpeg"
          multiple
          hidden
          onChange={(event) => {
            const files = event.target.files ? [...event.target.files] : []
            event.target.value = ''
            if (files.length) void takeLoose(files, false)
          }}
        />
        <input
          ref={(node) => {
            folderRef.current = node
            node?.setAttribute('webkitdirectory', '')
            node?.setAttribute('directory', '')
          }}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = event.target.files ? [...event.target.files] : []
            event.target.value = ''
            if (files.length) void takeFolder(files)
          }}
        />
        <input
          ref={zipRef}
          type="file"
          accept=".zip,.rar,application/zip,application/vnd.rar,application/x-rar-compressed"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void takeArchive(file)
          }}
        />
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <ScreenshotImportReportView report={report} />
      <ScreenshotFilmstrip
        shots={shots}
        onChange={(next) => onChange({ shots: next, source, report, orderDirty: true })}
      />
      <p className="hint">Картинки не обезличиваются автоматически: студия не распознаёт текст на скриншотах.</p>
    </div>
  )
}
