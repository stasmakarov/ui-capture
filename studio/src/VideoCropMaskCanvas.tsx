import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  clampRect,
  isMaskActiveAt,
  rectFromDrag,
  type VideoRect,
  type VideoUiMask,
} from './videoStudio.ts'
import { clientPointToViewport, resizeBox, type ResizeHandle } from './screenshotStudio.ts'

const HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

type DragMode =
  | { kind: 'draw'; start: { x: number; y: number } }
  | { kind: 'move'; start: { x: number; y: number }; origin: VideoRect; target: 'crop' | string }
  | { kind: 'resize'; handle: ResizeHandle; target: 'crop' | string }

export function VideoCropMaskCanvas({
  src,
  sourceSize,
  crop,
  masks,
  currentMs,
  tool,
  selectedMaskId,
  disabled,
  onCropChange,
  onMaskChange,
  onSelectMask,
  onCreateMask,
}: {
  src: string
  sourceSize: { width: number; height: number }
  crop: VideoRect | null
  masks: VideoUiMask[]
  currentMs: number
  tool: 'crop' | 'mask'
  selectedMaskId: string | null
  disabled?: boolean
  onCropChange: (crop: VideoRect | null) => void
  onMaskChange: (id: string, rect: VideoRect) => void
  onSelectMask: (id: string | null) => void
  onCreateMask: (rect: VideoRect) => void
}) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [draft, setDraft] = useState<VideoRect | null>(null)
  const [dragMode, setDragMode] = useState<DragMode | null>(null)
  const drag = useRef<DragMode | null>(null)

  function setDrag(next: DragMode | null) {
    drag.current = next
    setDragMode(next)
  }

  function pointFromEvent(event: ReactPointerEvent): { x: number; y: number } | null {
    const image = imageRef.current
    if (!image) return null
    return clientPointToViewport(event.clientX, event.clientY, image.getBoundingClientRect(), sourceSize)
  }

  function targetRect(target: 'crop' | string): VideoRect | null {
    if (target === 'crop') return crop
    return masks.find((mask) => mask.id === target) ?? null
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0) return
    const point = pointFromEvent(event)
    if (!point) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const handle = (event.target as HTMLElement).dataset.handle as ResizeHandle | undefined
    const boxId = (event.target as HTMLElement).dataset.box as string | undefined
    const hitMatchesTool = Boolean(boxId) && (tool === 'crop' ? boxId === 'crop' : boxId !== 'crop')
    if (handle && boxId && hitMatchesTool) {
      setDrag({ kind: 'resize', handle, target: boxId })
      if (boxId !== 'crop') onSelectMask(boxId)
      return
    }
    if (boxId && hitMatchesTool) {
      const origin = targetRect(boxId)
      if (!origin) return
      setDrag({ kind: 'move', start: point, origin, target: boxId })
      if (boxId !== 'crop') onSelectMask(boxId)
      return
    }
    setDrag({ kind: 'draw', start: point })
    setDraft({ x: point.x, y: point.y, width: 0, height: 0 })
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const mode = drag.current
    if (!mode) return
    const point = pointFromEvent(event)
    if (!point) return
    if (mode.kind === 'draw') {
      setDraft(rectFromDrag(mode.start, point, sourceSize))
      return
    }
    if (mode.kind === 'move') {
      const next = clampRect({
        x: mode.origin.x + (point.x - mode.start.x),
        y: mode.origin.y + (point.y - mode.start.y),
        width: mode.origin.width,
        height: mode.origin.height,
      }, sourceSize)
      setDraft(next)
      return
    }
    const origin = targetRect(mode.target)
    if (!origin) return
    setDraft(clampRect(resizeBox(origin, mode.handle, point, sourceSize), sourceSize))
  }

  function finish(event: ReactPointerEvent<HTMLDivElement>) {
    const mode = drag.current
    if (!mode) return
    const next = draft
    setDrag(null)
    setDraft(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!next || next.width < 8 || next.height < 8) return
    if (mode.kind === 'draw') {
      if (tool === 'crop') onCropChange(next)
      else onCreateMask(next)
      return
    }
    if (mode.target === 'crop') onCropChange(next)
    else onMaskChange(mode.target, next)
  }

  function boxStyle(rect: VideoRect) {
    return {
      left: `${(rect.x / sourceSize.width) * 100}%`,
      top: `${(rect.y / sourceSize.height) * 100}%`,
      width: `${(rect.width / sourceSize.width) * 100}%`,
      height: `${(rect.height / sourceSize.height) * 100}%`,
    }
  }

  const shownCrop = dragMode && (dragMode.kind !== 'draw' ? dragMode.target === 'crop' : tool === 'crop')
    ? (draft ?? crop)
    : crop

  return (
    <div className="screen-preview video-canvas">
      <img ref={imageRef} alt="Кадр видео" src={src} draggable={false} />
      <div
        className="shot-zone-layer"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        {shownCrop && (
          <div className="video-crop-box" data-box="crop" style={boxStyle(shownCrop)}>
            {HANDLES.map((handle) => (
              <span key={handle} className={`shot-handle ${handle}`} data-handle={handle} data-box="crop" />
            ))}
          </div>
        )}
        {masks.map((mask) => {
          const moving = dragMode && dragMode.kind !== 'draw' && dragMode.target === mask.id
          const shown = moving ? (draft ?? mask) : mask
          const active = isMaskActiveAt(mask, currentMs)
          return (
            <div
              key={mask.id}
              data-box={mask.id}
              className={`video-mask-box ${mask.mode}${selectedMaskId === mask.id ? ' selected' : ''}${active ? '' : ' inactive'}`}
              style={{
                ...boxStyle(shown),
                background: mask.mode === 'fill' ? (mask.color ?? '#000000') : undefined,
              }}
            >
              {selectedMaskId === mask.id && HANDLES.map((handle) => (
                <span key={handle} className={`shot-handle ${handle}`} data-handle={handle} data-box={mask.id} />
              ))}
            </div>
          )
        })}
        {draft && dragMode?.kind === 'draw' && (
          <div className={tool === 'crop' ? 'video-crop-box' : 'video-mask-box blur'} style={boxStyle(draft)} />
        )}
      </div>
    </div>
  )
}
