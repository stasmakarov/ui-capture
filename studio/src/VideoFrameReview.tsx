import { useState } from 'react'
import { IconDown, IconUp } from './icons.tsx'
import { moveItem } from './screenshotStudio.ts'
import { formatTimecode, parseTimecode } from './videoStudio.ts'

export type ReviewFrame = {
  id: string
  tMs: number
  previewUrl: string
}

export function VideoFrameReview({
  frames,
  range,
  currentMs,
  busy,
  onChange,
  onShift,
  onRetime,
  onAddAt,
  onSelectTime,
}: {
  frames: ReviewFrame[]
  range: { startMs: number; endMs: number }
  currentMs: number
  busy?: boolean
  onChange: (frames: ReviewFrame[]) => void
  onShift: (id: string, deltaMs: number) => void
  onRetime: (id: string, tMs: number) => void
  onAddAt: (tMs: number) => void
  onSelectTime: (tMs: number) => void
}) {
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  return (
    <div className="video-review">
      <div className="row">
        <button
          type="button"
          className="tertiary"
          disabled={busy}
          onClick={() => onAddAt(currentMs)}
        >
          Добавить кадр в текущей позиции
        </button>
        <span className="meta">Текущее время: {formatTimecode(currentMs, true)}</span>
      </div>
      {frames.length === 0 && <p className="muted">Кадров пока нет. Нарежьте видео или добавьте кадр вручную.</p>}
      <ol className="shot-filmstrip video-filmstrip">
        {frames.map((frame, index) => (
          <li
            key={frame.id}
            className={dragOver === index ? 'drag-over' : undefined}
            draggable={!busy}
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
              onChange(moveItem(frames, Number(event.dataTransfer.getData('text/plain')), index))
            }}
          >
            <button type="button" className="video-frame-thumb" onClick={() => onSelectTime(frame.tMs)}>
              <img alt="" src={frame.previewUrl} />
            </button>
            <div className="shot-filmstrip-meta">
              <strong>{index + 1}. {formatTimecode(frame.tMs, true)}</strong>
              <div className="row">
                <button type="button" className="tertiary" disabled={busy} onClick={() => onShift(frame.id, -2000)}>−2 с</button>
                <button type="button" className="tertiary" disabled={busy} onClick={() => onShift(frame.id, -1000)}>−1 с</button>
                <button type="button" className="tertiary" disabled={busy} onClick={() => onShift(frame.id, 1000)}>+1 с</button>
                <button type="button" className="tertiary" disabled={busy} onClick={() => onShift(frame.id, 2000)}>+2 с</button>
              </div>
              <label className="field">
                Точное время
                <input
                  value={drafts[frame.id] ?? formatTimecode(frame.tMs, true)}
                  disabled={busy}
                  onChange={(event) => setDrafts((current) => ({ ...current, [frame.id]: event.target.value }))}
                  onBlur={() => {
                    const parsed = parseTimecode(drafts[frame.id] ?? '')
                    if (parsed == null) return
                    onRetime(frame.id, Math.min(range.endMs, Math.max(range.startMs, parsed)))
                    setDrafts((current) => {
                      const next = { ...current }
                      delete next[frame.id]
                      return next
                    })
                  }}
                />
              </label>
            </div>
            <div className="step-move">
              <button type="button" className="icon" title="Выше" aria-label="Переместить выше" disabled={busy || index === 0} onClick={() => onChange(moveItem(frames, index, index - 1))}>
                <IconUp />
              </button>
              <button type="button" className="icon" title="Ниже" aria-label="Переместить ниже" disabled={busy || index === frames.length - 1} onClick={() => onChange(moveItem(frames, index, index + 1))}>
                <IconDown />
              </button>
            </div>
            <button
              type="button"
              className="tertiary danger-text"
              disabled={busy}
              onClick={() => {
                URL.revokeObjectURL(frame.previewUrl)
                onChange(frames.filter((item) => item.id !== frame.id))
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
