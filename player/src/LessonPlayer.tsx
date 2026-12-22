import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  checkboxActionLabel,
  createState,
  currentScreen,
  expectedCheckedOf,
  inputDemoValue,
  lessonAttachmentsOf,
  lessonHasTaskPanel,
  lessonScorePercent,
  lessonTaskBrief,
  reduceLesson,
  type Attempt,
  type Lesson,
  type Mode,
  type RenderMode,
  type RuntimeState,
} from '../../shared/lesson.ts';
import { Stage } from './Stage.tsx';
import { isScreenshotOnlyLesson } from './screenshotLesson.ts';
import type { LessonSource } from './lessonSource.ts';
import type { AttemptFinishResult, AttemptReporter, AttemptStartResult } from './attemptReporter.ts';
import { createTelemetry, type LessonTelemetry } from './telemetry.ts';

const MODES: { id: Mode; label: string; note: string }[] = [
  { id: 'show', label: 'Покажи', note: 'Шаги выполняются сами, цель подсвечивается' },
  { id: 'try', label: 'Попробуй', note: 'Подсказка после двух ошибок' },
  { id: 'test', label: 'Проверь', note: 'Без подсказок, оценка в конце' },
];

export type LessonPlayerProps = {
  source: LessonSource;
  attemptReporter?: AttemptReporter;
  lessonVersionId?: string;
  groupId?: string;
  initialMode?: Mode;
  passScore?: number;
  exitLabel?: string;
  embedded?: boolean;
  hideModeSwitch?: boolean;
  hideExit?: boolean;
  inspect?: boolean;
  fillWidth?: boolean;
  renderMode?: RenderMode;
  highlightHotspot?: boolean;
  seekStepIndex?: number;
  seekNonce?: number;
  onModeChange?: (mode: Mode) => void;
  onAttemptStarted?: (attempt: AttemptStartResult) => void;
  onAttemptFinished?: (result: AttemptFinishResult) => void;
  onExit?: () => void;
  onLoadError?: (message: string) => void;
  onLessonReady?: (lesson: Lesson) => void;
  onStepChange?: (stepIndex: number, status: RuntimeState['status']) => void;
};

export function LessonPlayer({
  source,
  attemptReporter,
  lessonVersionId,
  groupId,
  initialMode = 'try',
  passScore,
  exitLabel = 'К каталогу',
  embedded = false,
  hideModeSwitch = false,
  hideExit = false,
  inspect = false,
  fillWidth = false,
  renderMode: renderModeProp,
  highlightHotspot = false,
  seekStepIndex,
  seekNonce,
  onModeChange,
  onAttemptStarted,
  onAttemptFinished,
  onExit,
  onLoadError,
  onLessonReady,
  onStepChange,
}: LessonPlayerProps) {
  const startMode: Mode = inspect ? 'try' : initialMode;
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(startMode);
  const [renderMode, setRenderMode] = useState<RenderMode>(renderModeProp ?? 'dom');
  const [runtime, setRuntime] = useState<RuntimeState>(() => createState(startMode));
  const [paused, setPaused] = useState(false);
  const [readyToken, setReadyToken] = useState<string | null>(null);
  const [documentHtml, setDocumentHtml] = useState<string | null>(null);
  const [htmlReady, setHtmlReady] = useState(false);
  const [htmlFailed, setHtmlFailed] = useState(false);
  const [screenshotSrc, setScreenshotSrc] = useState('');
  const [finishResult, setFinishResult] = useState<AttemptFinishResult | null>(null);
  const [localScore, setLocalScore] = useState<number | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const telemetryRef = useRef<LessonTelemetry | null>(null);
  const finishingRef = useRef(false);
  const onLoadErrorRef = useRef(onLoadError);

  useEffect(() => {
    onLoadErrorRef.current = onLoadError;
  }, [onLoadError]);

  useEffect(() => {
    if (renderModeProp) setRenderMode(renderModeProp);
  }, [renderModeProp]);

  useEffect(() => {
    let cancelled = false;
    setLesson(null);
    setLessonError(null);
    setReadyToken(null);
    setFinishResult(null);
    setLocalScore(null);
    setTaskOpen(false);
    setHtmlFailed(false);
    setMode(startMode);
    source.loadLesson()
      .then((parsed) => {
        if (cancelled) return;
        setLesson(parsed);
        setRenderMode(renderModeProp ?? (isScreenshotOnlyLesson(parsed) ? 'screenshot' : 'dom'));
        setRuntime(createState(startMode));
        setPaused(false);
        telemetryRef.current = createTelemetry(parsed);
        telemetryRef.current.start();
        onLessonReady?.(parsed);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : 'Не удалось открыть урок';
        setLessonError(message);
        onLoadErrorRef.current?.(message);
      });
    return () => {
      cancelled = true;
    };
    // startMode is captured when a source is opened; later mode switches stay inside the player
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  useEffect(() => {
    if (!lesson || seekNonce == null || seekStepIndex == null) return;
    const last = Math.max(0, lesson.steps.length - 1);
    const index = Math.min(Math.max(0, seekStepIndex), last);
    setRuntime({
      ...createState(mode),
      stepIndex: index,
      status: 'play',
    });
    setPaused(inspect);
    setFinishResult(null);
    setLocalScore(null);
    finishingRef.current = false;
  }, [inspect, lesson, mode, seekNonce, seekStepIndex]);

  useEffect(() => {
    onStepChange?.(runtime.stepIndex, runtime.status);
  }, [onStepChange, runtime.status, runtime.stepIndex]);

  const screen = lesson ? currentScreen(lesson, runtime) : undefined;
  const step = lesson && runtime.status === 'play' ? lesson.steps[runtime.stepIndex] ?? null : null;
  const screenshotOnly = lesson ? isScreenshotOnlyLesson(lesson) : false;
  const htmlUsable = Boolean(screen?.html) && Boolean(documentHtml) && !htmlFailed;
  const requestedRenderMode: RenderMode = screenshotOnly
    ? 'screenshot'
    : inspect
      ? (renderModeProp ?? renderMode)
      : 'dom';
  const effectiveRenderMode: RenderMode = screenshotOnly || !htmlUsable ? 'screenshot' : requestedRenderMode;
  const ready = readyToken === `${effectiveRenderMode}:${screen?.id ?? ''}`;
  const htmlCacheRef = useRef<Record<string, string | null>>({});
  const playbackMode: Mode = inspect ? 'try' : mode;

  useEffect(() => {
    htmlCacheRef.current = {};
    setHtmlFailed(false);
  }, [source, lesson]);

  useEffect(() => {
    setHtmlFailed(false);
  }, [renderModeProp, screen?.id]);

  useEffect(() => {
    if (!lesson || !screen) return;
    let cancelled = false;
    const cached = htmlCacheRef.current[screen.id];
    if (cached !== undefined) {
      setDocumentHtml(cached);
      try {
        setScreenshotSrc(source.resolveAssetUrl(screen.screenshot));
      } catch {
        setScreenshotSrc('');
      }
      setHtmlReady(true);
      return;
    }
    setHtmlReady(false);
    setReadyToken(null);
    const load = async () => {
      const html = await source.loadScreenHtml(screen);
      if (cancelled) return;
      htmlCacheRef.current[screen.id] = html;
      setDocumentHtml(html);
      setScreenshotSrc(source.resolveAssetUrl(screen.screenshot));
      setHtmlReady(true);
    };
    void load().catch(() => {
      if (cancelled) return;
      htmlCacheRef.current[screen.id] = null;
      setDocumentHtml(null);
      try {
        setScreenshotSrc(source.resolveAssetUrl(screen.screenshot));
      } catch {
        setScreenshotSrc('');
      }
      setHtmlReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [lesson, screen, source]);

  useEffect(() => {
    if (!attemptReporter || !lesson || !lessonVersionId) return;
    let cancelled = false;
    finishingRef.current = false;
    attemptReporter.resetForNewAttempt();
    telemetryRef.current = createTelemetry(lesson);
    telemetryRef.current.start();
    void attemptReporter.startAttempt({
      lessonVersionId,
      groupId,
      mode: playbackMode,
      renderMode: effectiveRenderMode,
    }).then((started) => {
      if (!cancelled) onAttemptStarted?.(started);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [attemptReporter, lesson, lessonVersionId, groupId, playbackMode, effectiveRenderMode, onAttemptStarted]);

  useEffect(() => {
    if (!lesson || inspect || playbackMode !== 'show' || runtime.status !== 'play' || !step?.audio) return;
    const src = step.audio.startsWith('data:') ? step.audio : source.resolveAssetUrl(step.audio);
    const audio = new Audio(src);
    void audio.play().catch(() => undefined);
    return () => {
      audio.pause();
    };
  }, [inspect, lesson, playbackMode, runtime.status, step?.id, step?.audio, source]);

  const finishIfNeeded = useCallback(async (next: RuntimeState) => {
    if (next.status !== 'done' || finishingRef.current) return;
    finishingRef.current = true;
    const telemetry = telemetryRef.current;
    const snapshot = telemetry?.finish() ?? { durationMs: 0, steps: [] };
    if (lesson) {
      const passed = lesson.steps.map((_, index) => snapshot.steps[index]?.firstTry === true);
      setLocalScore(lessonScorePercent(lesson.steps, passed));
    }
    if (!attemptReporter) return;
    try {
      const result = await attemptReporter.finishAttempt(snapshot.durationMs);
      setFinishResult(result);
      onAttemptFinished?.(result);
    } catch {
      // очередь остаётся в localStorage
    }
  }, [attemptReporter, lesson, onAttemptFinished]);

  const publishStep = useCallback((result: ReturnType<LessonTelemetry['recordAttempt']>) => {
    if (!result || !attemptReporter) return;
    void attemptReporter.recordStepResult(result).catch(() => undefined);
  }, [attemptReporter]);

  useEffect(() => {
    if (inspect || !lesson || playbackMode !== 'show' || runtime.status !== 'play' || paused || !ready) return;
    const current = lesson.steps[runtime.stepIndex];
    if (!current) return;
    const delay = current.action === 'input' ? 1800 : 1400;
    const timer = window.setTimeout(() => {
      setRuntime((prev) => {
        const next = reduceLesson(lesson, prev, { type: 'show-advance' });
        publishStep(telemetryRef.current?.recordShowAdvance(prev, next) ?? null);
        void finishIfNeeded(next);
        return next;
      });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [inspect, lesson, playbackMode, runtime.status, runtime.stepIndex, paused, ready, publishStep, finishIfNeeded]);

  const onReady = useCallback((token: string) => setReadyToken(token), []);
  const onHtmlFailed = useCallback(() => {
    setHtmlFailed(true);
    setReadyToken(null);
  }, []);
  const onAttempt = useCallback((attempt: Attempt) => {
    if (!lesson || playbackMode === 'show') return;
    setRuntime((prev) => {
      if (prev.status === 'done') return prev;
      const next = reduceLesson(lesson, prev, { type: 'attempt', attempt });
      publishStep(telemetryRef.current?.recordAttempt(attempt, prev, next) ?? null);
      void finishIfNeeded(next);
      return next;
    });
  }, [lesson, playbackMode, publishStep, finishIfNeeded]);

  function switchMode(next: Mode) {
    if (inspect) return;
    setMode(next);
    onModeChange?.(next);
    setRuntime(createState(next));
    setPaused(false);
    setFinishResult(null);
    setLocalScore(null);
    finishingRef.current = false;
    if (lesson) {
      telemetryRef.current = createTelemetry(lesson);
      telemetryRef.current.start();
    }
  }

  function restart() {
    setRuntime(createState(playbackMode));
    setPaused(false);
    setFinishResult(null);
    setLocalScore(null);
    finishingRef.current = false;
    if (lesson) {
      telemetryRef.current = createTelemetry(lesson);
      telemetryRef.current.start();
    }
    if (attemptReporter && lessonVersionId) {
      attemptReporter.resetForNewAttempt();
      void attemptReporter.startAttempt({
        lessonVersionId,
        groupId,
        mode: playbackMode,
        renderMode: effectiveRenderMode,
      }).then((started) => onAttemptStarted?.(started)).catch(() => undefined);
    }
  }

  if (lessonError) {
    return (
      <div className="app">
        {embedded ? null : <PlayerBanner title="Каталог записанных уроков" />}
        <main className="catalog">
          <p className="banner-error">{lessonError}</p>
          {onExit && <button type="button" onClick={onExit}>{exitLabel}</button>}
        </main>
      </div>
    );
  }

  if (!lesson || !screen || !htmlReady) {
    return (
      <div className="app">
        {embedded ? null : <PlayerBanner title={lesson?.title ?? 'Каталог записанных уроков'} />}
        <main className="catalog"><p className="muted">Загрузка урока…</p></main>
      </div>
    );
  }

  return (
    <div className={highlightHotspot ? 'app highlight-hotspot' : 'app'}>
      {embedded ? null : <PlayerBanner title={lesson.title} />}
      <Player
        lesson={lesson}
        screenTitle={screen.title}
        step={step}
        runtime={runtime}
        mode={playbackMode}
        screenshotOnly={screenshotOnly}
        viewport={screen.viewport}
        paused={paused}
        passScore={passScore}
        finishResult={finishResult}
        localScore={localScore}
        resolveAssetUrl={(relativePath) => source.resolveAssetUrl(relativePath)}
        exitLabel={exitLabel}
        hideModeSwitch={hideModeSwitch || inspect}
        hideExit={hideExit || inspect}
        fillWidth={fillWidth}
        taskOpen={taskOpen}
        onToggleTask={() => setTaskOpen((value) => !value)}
        onMode={switchMode}
        onPause={() => setPaused((value) => !value)}
        onNext={() => setRuntime((prev) => {
          const next = reduceLesson(lesson, prev, { type: 'show-advance' });
          publishStep(telemetryRef.current?.recordShowAdvance(prev, next) ?? null);
          void finishIfNeeded(next);
          return next;
        })}
        onRestart={restart}
        onCatalog={() => onExit?.()}
      >
        <Stage
          lessonId={lesson.id}
          screen={screen}
          documentHtml={documentHtml}
          screenshotSrc={screenshotSrc || source.resolveAssetUrl(screen.screenshot)}
          step={step}
          renderMode={effectiveRenderMode}
          interactive={playbackMode !== 'show' && runtime.status === 'play'}
          demoValue={playbackMode === 'show' && step?.action === 'input' ? inputDemoValue(step) : null}
          demoChecked={playbackMode === 'show' && step ? expectedCheckedOf(step) ?? null : null}
          highlightHotspot={highlightHotspot}
          disableAutoScroll={inspect}
          onAttempt={onAttempt}
          onReady={onReady}
          onHtmlFailed={onHtmlFailed}
        />
      </Player>
    </div>
  );
}

export function PlayerBanner({ title }: { title: string }) {
  return (
    <header className="banner">
      <div className="banner-mark" aria-hidden="true" />
      <div>
        <strong>Учебный тренажёр</strong>
        <span>{title}</span>
      </div>
    </header>
  );
}

function Player({
  lesson,
  screenTitle,
  step,
  runtime,
  mode,
  screenshotOnly,
  viewport,
  paused,
  passScore,
  finishResult,
  localScore,
  resolveAssetUrl,
  exitLabel,
  hideModeSwitch,
  hideExit,
  fillWidth,
  taskOpen,
  onToggleTask,
  onMode,
  onPause,
  onNext,
  onRestart,
  onCatalog,
  children,
}: {
  lesson: Lesson;
  screenTitle: string;
  step: Lesson['steps'][number] | null;
  runtime: RuntimeState;
  mode: Mode;
  screenshotOnly: boolean;
  viewport: { width: number; height: number };
  paused: boolean;
  passScore?: number;
  finishResult: AttemptFinishResult | null;
  localScore: number | null;
  resolveAssetUrl: (relativePath: string) => string;
  exitLabel: string;
  hideModeSwitch?: boolean;
  hideExit?: boolean;
  fillWidth?: boolean;
  taskOpen: boolean;
  onToggleTask: () => void;
  onMode: (mode: Mode) => void;
  onPause: () => void;
  onNext: () => void;
  onRestart: () => void;
  onCatalog: () => void;
  children: ReactNode;
}) {
  const total = lesson.steps.length;
  const doneCount = runtime.status === 'done' ? total : runtime.stepIndex;
  const taskBrief = lessonTaskBrief(lesson);
  const attachments = lessonAttachmentsOf(lesson);
  const showTaskPanel = lessonHasTaskPanel(lesson);
  const scorePercent = typeof localScore === 'number' ? localScore : finishResult?.score;
  return (
    <div className="workspace">
      <FitFrame viewport={viewport} fillWidth={fillWidth}>{children}</FitFrame>
      <aside className="panel">
        <div className="panel-toolbar">
          <p className="screen-name">Экран: {screenTitle}</p>
          {showTaskPanel ? (
            <button
              type="button"
              className={taskOpen ? 'task-toggle on' : 'task-toggle'}
              aria-expanded={taskOpen}
              aria-controls="lesson-task-panel"
              onClick={onToggleTask}
            >
              Задание
            </button>
          ) : null}
        </div>
        {showTaskPanel && taskOpen ? (
          <section
            id="lesson-task-panel"
            className="task-panel"
            role="region"
            aria-label="Задание"
          >
            <div className="task-panel-head">
              <h2>Задание</h2>
              <button type="button" className="ghost" onClick={onToggleTask}>Закрыть</button>
            </div>
            {taskBrief ? <p className="task-panel-body">{taskBrief}</p> : null}
            {attachments.length > 0 ? (
              <ul className="task-attachments">
                {attachments.map((item) => (
                  <li key={item.id}>
                    <a href={resolveAssetUrl(item.path)} download={item.name} target="_blank" rel="noreferrer">
                      {item.name}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}
        {hideModeSwitch ? null : (
          <>
            <div className="switch" role="tablist" aria-label="Режим урока">
              {MODES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={mode === item.id}
                  className={mode === item.id ? 'on' : ''}
                  onClick={() => onMode(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="mode-note">{MODES.find((item) => item.id === mode)?.note}</p>
          </>
        )}
        {screenshotOnly ? (
          <p className="mode-note">Режим: скриншот</p>
        ) : null}
        {runtime.status === 'done' ? (
          <div className="result">
            <h2>{mode === 'test' ? 'Проверка завершена' : 'Урок пройден'}</h2>
            {mode === 'test' || mode === 'try' ? (
              <p>
                {mode === 'test' ? (
                  <>
                    С первой попытки: {finishResult?.firstTryCorrect ?? runtime.firstTryCorrect} из {total}.
                    Ошибок: {finishResult?.mistakes ?? runtime.mistakes}.
                  </>
                ) : (
                  <>Все шаги выполнены. </>
                )}
                {typeof scorePercent === 'number' ? ` Оценка: ${scorePercent}%.` : ''}
                {typeof passScore === 'number' ? ` Порог: ${passScore}%.` : ''}
                {finishResult?.passed === true ? ' Зачёт.' : ''}
                {finishResult?.passed === false ? ' Незачёт.' : ''}
              </p>
            ) : (
              <p>Все шаги выполнены.</p>
            )}
          </div>
        ) : (
          <div className="now">
            <p className="kicker">Шаг {runtime.stepIndex + 1} из {total}</p>
            <p className="instruction">{mode === 'test' ? 'Выполните действие на экране без подсказки.' : step?.instruction}</p>
            {mode === 'show' && step && expectedCheckedOf(step) !== undefined ? (
              <p className="hint">{checkboxActionLabel(expectedCheckedOf(step)!)}</p>
            ) : null}
            {mode === 'show' && step?.narration ? <p className="hint">Комментарий: {step.narration}</p> : null}
          </div>
        )}
        {runtime.error && <p className="error" role="alert">{runtime.error}</p>}
        {runtime.hint && <p className="hint">Подсказка: {runtime.hint}</p>}
        <ol className="steps">
          {lesson.steps.map((item, index) => {
            const status = runtime.status === 'done' || index < doneCount ? 'done' : index === runtime.stepIndex ? 'current' : 'wait';
            return (
              <li key={item.id} className={status}>
                <span>{index + 1}</span>
                <p>{labelFor(item.instruction, status, mode)}</p>
              </li>
            );
          })}
        </ol>
        <div className="actions">
          {mode === 'show' && runtime.status === 'play' && (
            <>
              <button type="button" onClick={onPause}>{paused ? 'Дальше само' : 'Пауза'}</button>
              <button type="button" onClick={onNext}>Далее</button>
            </>
          )}
          <button type="button" onClick={onRestart}>Сначала</button>
          {hideExit ? null : <button type="button" className="ghost" onClick={onCatalog}>{exitLabel}</button>}
        </div>
      </aside>
    </div>
  );
}

function FitFrame({
  viewport,
  fillWidth = false,
  children,
}: {
  viewport: { width: number; height: number };
  fillWidth?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const width = viewport.width > 0 ? viewport.width : 1280;
  const height = viewport.height > 0 ? viewport.height : 800;
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const apply = () => {
      const available = Math.max(0, Math.floor(node.clientWidth) - (fillWidth ? 0 : 8));
      const next = fillWidth
        ? Math.max(0.2, available / width)
        : Math.min(1, Math.max(0.2, available / width));
      setScale(next);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, [fillWidth, width]);
  return (
    <div className={fillWidth ? 'stage-wrap stage-wrap-fill' : 'stage-wrap'} ref={ref}>
      <div className="scaler" style={{ width: fillWidth ? Math.floor(width * scale) : width * scale, height: height * scale }}>
        <div className="scaled" style={{ transform: `scale(${scale})`, width, height }}>{children}</div>
      </div>
    </div>
  );
}

function labelFor(instruction: string, status: string, mode: Mode): string {
  if (status === 'done') return instruction;
  if (mode === 'test') return status === 'current' ? 'Без подсказки' : 'Скрыто';
  if (status === 'wait') return 'Скрыто до этого шага';
  return instruction;
}
