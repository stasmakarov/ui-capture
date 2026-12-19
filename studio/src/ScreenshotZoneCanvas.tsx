import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { Box } from '../../shared/lesson.ts'
import {
  MIN_ZONE_SIZE,
  boxFromDrag,
  clientPointToViewport,
  clampBox,
  pointInBox,
  resizeBox,
  zoneIsDrawn,
  type ResizeHandle,
} from './screenshotStudio.ts'

const HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

type DragMode =
  | { kind: 'draw'; start: { x: number; y: number } }
  | { kind: 'move'; start: { x: number; y: number }; origin: Box }
  | { kind: 'resize'; handle: ResizeHandle }

export function ScreenshotZoneCanvas({
  src,
  alt,
  viewport,
  box,
  onChange,
}: {
  src: string
  alt: string
  viewport: { width: number; height: number }
  box: Box
  onChange: (box: Box) => void
}) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [draft, setDraft] = useState<Box | null>(null)
  const drag = useRef<DragMode | null>(null)
  const shown = draft ?? box
  const drawn = zoneIsDrawn(shown)

  function pointFromEvent(event: ReactPointerEvent): { x: number; y: number } | null {
    const image = imageRef.current
    if (!image) return null
    return clientPointToViewport(event.clientX, event.clientY, image.getBoundingClientRect(), viewport)
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const point = pointFromEvent(event)
    if (!point) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const handle = (event.target as HTMLElement).dataset.handle as ResizeHandle | undefined
    if (handle && drawn) {
      drag.current = { kind: 'resize', handle }
      return
    }
    if (drawn && pointInBox(point, box)) {
      drag.current = { kind: 'move', start: point, origin: box }
      return
    }
    drag.current = { kind: 'draw', start: point }
    setDraft({ x: point.x, y: point.y, width: 0, height: 0 })
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const mode = drag.current
    if (!mode) return
    const point = pointFromEvent(event)
    if (!point) return
    if (mode.kind === 'draw') {
      setDraft(boxFromDrag(mode.start, point, viewport))
      return
    }
    if (mode.kind === 'move') {
      setDraft(clampBox({
        x: mode.origin.x + (point.x - mode.start.x),
        y: mode.origin.y + (point.y - mode.start.y),
        width: mode.origin.width,
        height: mode.origin.height,
      }, viewport))
      return
    }
    setDraft(resizeBox(box, mode.handle, point, viewport))
  }

  function finish(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return
    const next = draft
    drag.current = null
    setDraft(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (next && next.width >= MIN_ZONE_SIZE && next.height >= MIN_ZONE_SIZE) onChange(next)
  }

  return (
    <div className="screen-preview shot-zone">
      <img ref={imageRef} alt={alt} src={src} draggable={false} />
      <div
        className="shot-zone-layer"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        {drawn && (
          <div
            className="hotspot-mark shot-zone-box"
            style={{
              left: `${(shown.x / viewport.width) * 100}%`,
              top: `${(shown.y / viewport.height) * 100}%`,
              width: `${(shown.width / viewport.width) * 100}%`,
              height: `${(shown.height / viewport.height) * 100}%`,
            }}
          >
            {HANDLES.map((handle) => (
              <span key={handle} className={`shot-handle ${handle}`} data-handle={handle} />
            ))}
          </div>
        )}
      </div>
      <div className="shot-zone-meta">
        <span className="meta">
          {drawn ? `${shown.x}, ${shown.y}, ${shown.width} × ${shown.height}` : 'Нарисуйте активную зону'}
        </span>
        <button
          type="button"
          className="tertiary"
          disabled={!drawn}
          onClick={() => onChange({ x: 0, y: 0, width: 0, height: 0 })}
        >
          Сбросить зону
        </button>
      </div>
    </div>
  )
}
