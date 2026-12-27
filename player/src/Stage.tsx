import { useEffect, useState, useRef, type CSSProperties } from 'react';
import {
  checkboxActionLabel,
  expectedCheckedOf,
  inputMatchModeOf,
  screenshotControlAttempt,
  type Attempt,
  type LessonScreen,
  type LessonStep,
  type RenderMode,
} from '../../shared/lesson.ts';
import { optionsForSelect } from './selectOptions.ts';
import { querySelectorDeep, restoreFrozenScroll } from '../../shared/frozenDom.ts';
import { bindDocument } from './domAttempts.ts';

type StageProps = {
  lessonId: string;
  screen: LessonScreen;
  documentHtml: string | null;
  screenshotSrc: string;
  step: LessonStep | null;
  renderMode: RenderMode;
  interactive: boolean;
  demoValue: string | null;
  demoChecked?: boolean | null;
  highlightHotspot?: boolean;
  disableAutoScroll?: boolean;
  onAttempt: (attempt: Attempt) => void;
  onReady: (token: string) => void;
  onHtmlFailed?: () => void;
};

function boxStyle(box: LessonScreen['hotspots'][number]['box']): CSSProperties {
  return {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${Math.max(box.width, 8)}px`,
    height: `${Math.max(box.height, 8)}px`,
  };
}

export function Stage({ lessonId, screen, documentHtml, screenshotSrc, step, renderMode, interactive, demoValue, demoChecked = null, highlightHotspot = false, disableAutoScroll = false, onAttempt, onReady, onHtmlFailed }: StageProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const attemptRef = useRef(onAttempt);
  const interactiveRef = useRef(interactive);
  const stepRef = useRef(step);
  const demoRef = useRef(demoValue);
  const demoCheckedRef = useRef(demoChecked);
  const highlightRef = useRef(highlightHotspot);
  const autoScrollRef = useRef(!disableAutoScroll);
  const htmlFailedRef = useRef(onHtmlFailed);
  attemptRef.current = onAttempt;
  interactiveRef.current = interactive;
  stepRef.current = step;
  demoRef.current = demoValue;
  demoCheckedRef.current = demoChecked;
  highlightRef.current = highlightHotspot;
  autoScrollRef.current = !disableAutoScroll;
  htmlFailedRef.current = onHtmlFailed;
  const token = `${renderMode}:${screen.id}`;
  const fetchKey = `${lessonId}/${screen.html}`;
  const [fetchedHtml, setFetchedHtml] = useState<{ key: string; html: string } | null>(null);
  const pageHtml = documentHtml ?? (fetchedHtml?.key === fetchKey ? fetchedHtml.html : null);
  const wantsSelectHtml = renderMode === 'screenshot' && Boolean(screen.html) && screen.hotspots.some(
    (hotspot) => hotspot.kind === 'select' || (step?.action === 'select' && step.hotspotId === hotspot.id),
  );

  useEffect(() => {
    if (!wantsSelectHtml || documentHtml) return;
    let cancelled = false;
    void fetch(`/lessons/${lessonId}/${screen.html}`)
      .then(async (response) => {
        if (!response.ok) throw new Error('html');
        return response.text();
      })
      .then((html) => {
        if (!cancelled) setFetchedHtml({ key: fetchKey, html });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [wantsSelectHtml, documentHtml, lessonId, screen.html, fetchKey]);

  const scrollX = screen.scroll?.x;
  const scrollY = screen.scroll?.y;
  useEffect(() => {
    if (renderMode !== 'dom') return;
    const iframe = iframeRef.current;
    if (!iframe) return;
    const pageScroll = scrollX == null || scrollY == null ? null : { x: scrollX, y: scrollY };
    const onLoad = () => {
      const doc = iframe.contentDocument;
      if (!doc?.documentElement || !doc.body) return;
      const inline = documentHtml !== null;
      if (!inline && (doc.URL === 'about:blank' || doc.URL.startsWith('about:'))) return;
      if (inline && doc.body.childElementCount === 0) return;
      if (doc.documentElement.dataset.trainerBound === 'yes') return;
      bindFrameTree(doc, attemptRef, interactiveRef);
      restoreFrozenScroll(doc, pageScroll);
      paintDom(doc, stepRef.current, demoRef.current, demoCheckedRef.current, highlightRef.current, autoScrollRef.current);
      onReady(token);
    };
    iframe.addEventListener('load', onLoad);
    const timer = window.setInterval(onLoad, 100);
    const stop = window.setTimeout(() => window.clearInterval(timer), 3000);
    const fail = window.setTimeout(() => {
      const doc = iframe.contentDocument;
      if (doc?.documentElement?.dataset.trainerBound === 'yes') return;
      htmlFailedRef.current?.();
    }, 3200);
    return () => {
      iframe.removeEventListener('load', onLoad);
      window.clearInterval(timer);
      window.clearTimeout(stop);
      window.clearTimeout(fail);
    };
  }, [documentHtml, lessonId, screen.html, scrollX, scrollY, renderMode, token, onReady]);

  useEffect(() => {
    if (renderMode !== 'dom') return;
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    return paintDom(doc, step, demoValue, demoChecked, highlightHotspot, !disableAutoScroll);
  }, [renderMode, step, demoValue, demoChecked, token, highlightHotspot, disableAutoScroll]);

  useEffect(() => {
    if (renderMode === 'screenshot') onReady(token);
  }, [renderMode, token, onReady]);

  if (renderMode === 'screenshot' || (renderMode === 'dom' && !screen.html)) {
    const field = step?.action === 'input'
      ? screen.hotspots.find((hotspot) => hotspot.id === step.hotspotId)
      : undefined;
    const fileStep = !!step && step.action === 'input' && inputMatchModeOf(step) === 'anyFile';
    const anyNonEmpty = !!step && step.action === 'input' && inputMatchModeOf(step) === 'anyNonEmpty';
    const checkboxStep = !!step && expectedCheckedOf(step) !== undefined;
    const checkboxHotspot = checkboxStep && step
      ? screen.hotspots.find((hotspot) => hotspot.id === step.hotspotId)
      : undefined;
    return (
      <div
        className={highlightHotspot ? 'frame shot-frame highlight-hotspot' : 'frame shot-frame'}
        style={{ width: screen.viewport.width, height: screen.viewport.height }}
      >
        <img
          src={screenshotSrc}
          alt={screen.title}
          width={screen.viewport.width}
          height={screen.viewport.height}
          onLoad={() => onReady(token)}
        />
        {screen.hotspots.map((hotspot) => {
          if (field && hotspot.id === field.id) return null;
          if (checkboxHotspot && hotspot.id === checkboxHotspot.id) return null;
          const active = step?.hotspotId === hotspot.id;
          const asSelect = hotspot.kind === 'select' || (step?.action === 'select' && active);
          if (asSelect) {
            return (
              <ScreenshotSelect
                key={hotspot.id}
                hotspotId={hotspot.id}
                label={hotspot.label}
                style={boxStyle(hotspot.box)}
                active={active}
                highlightHotspot={highlightHotspot}
                options={optionsForSelect(hotspot, pageHtml, step)}
                interactive={interactive}
                onAttempt={(value, text) => onAttempt(screenshotControlAttempt(
                  { id: hotspot.id, kind: 'select' },
                  { value, text },
                ))}
              />
            );
          }
          return (
            <button
              key={hotspot.id}
              type="button"
              className={active ? (highlightHotspot ? 'spot spot-on spot-preview' : 'spot spot-on') : 'spot'}
              style={boxStyle(hotspot.box)}
              title={hotspot.label}
              data-hotspot={hotspot.id}
              disabled={!interactive}
              onClick={() => onAttempt(screenshotControlAttempt(hotspot))}
            />
          );
        })}
        {field && step && fileStep && (
          <ScreenshotFilePick
            key={`${step.id}:file`}
            label={field.label}
            style={boxStyle(field.box)}
            demoValue={demoValue}
            interactive={interactive}
            onAttempt={(value) => onAttempt({
              type: 'input',
              hotspotId: field.id,
              value,
              confirm: 'input',
            })}
          />
        )}
        {checkboxHotspot && step && (
          <ScreenshotCheckbox
            key={`${step.id}:checkbox`}
            label={checkboxHotspot.label}
            style={boxStyle(checkboxHotspot.box)}
            demoChecked={demoChecked}
            interactive={interactive}
            onAttempt={(checked) => onAttempt({ type: 'click', hotspotId: checkboxHotspot.id, checked })}
          />
        )}
        {field && step && !fileStep && (
          <ScreenshotField
            key={`${step.id}:${demoValue ?? ''}`}
            label={field.label}
            style={boxStyle(field.box)}
            placeholder={anyNonEmpty ? (field.placeholder || 'Любое значение') : field.placeholder}
            demoValue={demoValue}
            interactive={interactive}
            confirmOnBlur={anyNonEmpty}
            onAttempt={(value, confirm) => onAttempt({
              type: 'input',
              hotspotId: field.id,
              value,
              confirm,
            })}
          />
        )}
      </div>
    );
  }

  const fileHotspot = step?.action === 'input' && inputMatchModeOf(step) === 'anyFile'
    ? screen.hotspots.find((hotspot) => hotspot.id === step.hotspotId)
    : undefined;

  return (
    <div className={highlightHotspot ? 'frame-wrap highlight-hotspot' : 'frame-wrap'} style={{ width: screen.viewport.width, height: screen.viewport.height }}>
      <iframe
        ref={iframeRef}
        className="frame"
        title={screen.title}
        sandbox="allow-same-origin"
        {...(documentHtml ? { srcDoc: documentHtml } : { src: `/lessons/${lessonId}/${screen.html}` })}
      />
      {fileHotspot && (
        <button
          type="button"
          className="file-pick-overlay"
          style={boxStyle(fileHotspot.box)}
          title={fileHotspot.label || 'Выбрать файл'}
          aria-label={`Выбрать файл: ${fileHotspot.label || 'поле файла'}`}
          data-hotspot={fileHotspot.id}
          disabled={!interactive}
          onClick={() => onAttempt({ type: 'click', hotspotId: fileHotspot.id })}
        >
          {demoValue || 'Выбрать файл'}
        </button>
      )}
    </div>
  );
}

function ScreenshotSelect({
  hotspotId,
  label,
  style,
  active,
  highlightHotspot = false,
  options,
  interactive,
  onAttempt,
}: {
  hotspotId: string;
  label: string;
  style: CSSProperties;
  active: boolean;
  highlightHotspot?: boolean;
  options: { value: string; text: string }[];
  interactive: boolean;
  onAttempt: (value: string, text: string) => void;
}) {
  return (
    <select
      className={active ? (highlightHotspot ? 'shot-input spot-on spot-preview' : 'shot-input spot-on') : 'shot-input'}
      style={style}
      aria-label={label}
      data-hotspot={hotspotId}
      disabled={!interactive}
      defaultValue="__trainer_blank__"
      onChange={(event) => {
        const control = event.currentTarget;
        const option = control.selectedOptions[0];
        if (!option || control.selectedIndex <= 0) return;
        onAttempt(control.value, option.text);
      }}
    >
      <option value="__trainer_blank__" disabled hidden>Выберите</option>
      {options.map((option, index) => (
        <option key={`${index}:${option.value}:${option.text}`} value={option.value}>{option.text}</option>
      ))}
    </select>
  );
}

function ScreenshotFilePick({
  label,
  style,
  demoValue,
  interactive,
  onAttempt,
}: {
  label: string;
  style: CSSProperties;
  demoValue: string | null;
  interactive: boolean;
  onAttempt: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <span className="shot-file" style={style}>
      <button
        type="button"
        className="shot-input shot-file-btn"
        aria-label={label}
        disabled={!interactive && demoValue === null}
        onClick={() => {
          if (!interactive) return;
          inputRef.current?.click();
          onAttempt('файл');
        }}
      >
        {demoValue || 'Выбрать файл'}
      </button>
      <input
        ref={inputRef}
        type="file"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) onAttempt(file.name);
        }}
      />
    </span>
  );
}

function ScreenshotCheckbox({
  label,
  style,
  demoChecked,
  interactive,
  onAttempt,
}: {
  label: string;
  style: CSSProperties;
  demoChecked: boolean | null;
  interactive: boolean;
  onAttempt: (checked: boolean) => void;
}) {
  const [checked, setChecked] = useState(demoChecked === true);
  useEffect(() => {
    setChecked(demoChecked === true);
  }, [demoChecked]);
  const shown = demoChecked ?? checked;
  return (
    <label className="shot-input shot-checkbox" style={style}>
      <input
        type="checkbox"
        checked={shown}
        disabled={!interactive && demoChecked === null}
        aria-label={label || checkboxActionLabel(shown)}
        onChange={(event) => {
          if (!interactive) return;
          const next = event.currentTarget.checked;
          setChecked(next);
          onAttempt(next);
        }}
      />
      <span>{demoChecked === null ? label : checkboxActionLabel(demoChecked)}</span>
    </label>
  );
}

function ScreenshotField({
  label,
  style,
  placeholder,
  demoValue,
  interactive,
  confirmOnBlur = false,
  onAttempt,
}: {
  label: string;
  style: CSSProperties;
  placeholder?: string;
  demoValue: string | null;
  interactive: boolean;
  confirmOnBlur?: boolean;
  onAttempt: (value: string, confirm: 'enter' | 'input' | 'blur') => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    if (!input || demoValue === null) return;
    let index = 0;
    input.value = '';
    const timer = window.setInterval(() => {
      index += 1;
      input.value = demoValue.slice(0, index);
      if (index >= demoValue.length) window.clearInterval(timer);
    }, 32);
    return () => window.clearInterval(timer);
  }, [demoValue]);

  return (
    <input
      ref={ref}
      className="shot-input"
      style={style}
      data-hotspot="field"
      aria-label={label}
      placeholder={placeholder}
      readOnly={demoValue !== null || !interactive}
      onChange={(event) => onAttempt(event.target.value, 'input')}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onAttempt(event.currentTarget.value, 'enter');
      }}
      onBlur={(event) => {
        if (confirmOnBlur) onAttempt(event.currentTarget.value, 'blur');
      }}
    />
  );
}

function bindFrameTree(
  doc: Document,
  attemptRef: { current: ((attempt: Attempt) => void) | null },
  interactiveRef: { current: boolean },
) {
  bindDocument(doc, attemptRef, interactiveRef);
  for (const frame of doc.querySelectorAll('iframe, frame')) {
    try {
      const child = (frame as HTMLIFrameElement).contentDocument;
      if (child?.documentElement) bindFrameTree(child, attemptRef, interactiveRef);
    } catch {
      /* sandbox or ещё не загруженный srcdoc */
    }
  }
}

function paintDom(doc: Document, step: LessonStep | null, demoValue: string | null, demoChecked: boolean | null = null, highlightHotspot = false, autoScroll = true) {
  doc.querySelectorAll('.trainer-target').forEach((node) => node.classList.remove('trainer-target'));
  doc.querySelectorAll('.trainer-target-preview').forEach((node) => node.classList.remove('trainer-target-preview'));
  for (const frame of doc.querySelectorAll('iframe, frame')) {
    try {
      const child = (frame as HTMLIFrameElement).contentDocument;
      if (!child) continue;
      child.querySelectorAll('.trainer-target').forEach((node) => node.classList.remove('trainer-target'));
      child.querySelectorAll('.trainer-target-preview').forEach((node) => node.classList.remove('trainer-target-preview'));
    } catch {
      /* nested frame */
    }
  }
  if (!step) return;
  const target = querySelectorDeep(doc, `[data-hotspot="${CSS.escape(step.hotspotId)}"]`);
  if (!target || !('classList' in target)) return;
  const node = target as HTMLElement;
  node.classList.add('trainer-target');
  if (highlightHotspot) node.classList.add('trainer-target-preview');
  if (autoScroll) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (demoChecked !== null) {
    if (node.tagName === 'INPUT' && 'checked' in node) (node as HTMLInputElement).checked = demoChecked;
    else node.setAttribute('aria-checked', demoChecked ? 'true' : 'false');
    return;
  }
  if (demoValue === null || (node.tagName !== 'INPUT' && node.tagName !== 'TEXTAREA')) return;
  const field = node as HTMLInputElement;
  if (field.type === 'file' || field.type === 'checkbox') return;
  let index = 0;
  field.value = '';
  const timer = window.setInterval(() => {
    index += 1;
    field.value = demoValue.slice(0, index);
    if (index >= demoValue.length) window.clearInterval(timer);
  }, 32);
  return () => window.clearInterval(timer);
}
