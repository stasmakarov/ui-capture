import { useState } from 'react'
import { IconDown, IconUp } from './icons.tsx'
import { moveItem, previewShotFromFile, resizeImageFile, type PreviewShot } from './screenshotStudio.ts'

export function ScreenshotFilmstrip({
  shots,
  onChange,
}: {
  shots: PreviewShot[]
  onChange: (shots: PreviewShot[]) => void
}) {
  const [dragOver, setDragOver] = useState<number | null>(null)
  const oversized = shots.filter((shot) => shot.oversized)

  async function shrink(id: string) {
    const next: PreviewShot[] = []
    for (const shot of shots) {
      if (shot.id !== id) {
        next.push(shot)
        continue
      }
      const resized = await resizeImageFile(shot.file)
      URL.revokeObjectURL(shot.previewUrl)
      next.push(await previewShotFromFile(resized, shot.path))
    }
    onChange(next)
  }

  async function shrinkAll() {
    const next: PreviewShot[] = []
    for (const shot of shots) {
      if (!shot.oversized) {
        next.push(shot)
        continue
      }
      const resized = await resizeImageFile(shot.file)
      URL.revokeObjectURL(shot.previewUrl)
      next.push(await previewShotFromFile(resized, shot.path))
    }
    onChange(next)
  }

  if (shots.length === 0) return null

  return (
    <div className="shot-filmstrip-wrap">
      {oversized.length > 0 && (
        <div className="whisper">
          <p>
            {oversized.length === 1
              ? `Скриншот «${oversized[0]!.name}» больше 3840 px по стороне.`
              : `${oversized.length} скриншотов больше 3840 px по стороне.`}
            {' '}Можно уменьшить до 1920 px.
          </p>
          <button type="button" className="tertiary" onClick={() => void shrinkAll()}>Уменьшить до 1920 px</button>
        </div>
      )}
      <ol className="shot-filmstrip">
        {shots.map((shot, index) => (
          <li
            key={shot.id}
            className={dragOver === index ? 'drag-over' : undefined}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData('text/plain', String(index))
              event.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(event) => {
              event.preventDefault()
              setDragOver(index)
            }}
            onDragLeave={() => setDragOver((current) => current === index ? null : current)}
            onDrop={(event) => {
              event.preventDefault()
              setDragOver(null)
              onChange(moveItem(shots, Number(event.dataTransfer.getData('text/plain')), index))
            }}
          >
            <img alt="" src={shot.previewUrl} />
            <div className="shot-filmstrip-meta">
              <strong>{index + 1}. {shot.name}</strong>
              <span className="meta">{shot.width}×{shot.height}</span>
              {shot.oversized && (
                <button type="button" className="tertiary" onClick={() => void shrink(shot.id)}>Уменьшить</button>
              )}
            </div>
            <div className="step-move">
              <button type="button" className="icon" title="Выше" aria-label="Переместить выше" disabled={index === 0} onClick={() => onChange(moveItem(shots, index, index - 1))}>
                <IconUp />
              </button>
              <button type="button" className="icon" title="Ниже" aria-label="Переместить ниже" disabled={index === shots.length - 1} onClick={() => onChange(moveItem(shots, index, index + 1))}>
                <IconDown />
              </button>
            </div>
            <button
              type="button"
              className="tertiary danger-text"
              onClick={() => {
                URL.revokeObjectURL(shot.previewUrl)
                onChange(shots.filter((item) => item.id !== shot.id))
              }}
            >
              Удалить
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
