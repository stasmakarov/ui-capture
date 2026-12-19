import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_AUTO_RENDER_MATCH_THRESHOLD,
  parseAutoRenderMatchThreshold,
  type Hotspot,
  type Lesson,
  type ScreenFidelity,
} from '../../shared/lesson.ts';
import { lessonSteps, writeCatalog } from '../builder/build.ts';
import { applyHotspots, localizeHtml } from '../builder/html.ts';
import {
  FINAL_CAPTURE_FILE,
  PARTIAL_CAPTURE_FILE,
  readFinalCapture,
  readPartialCheckpoint,
  writeFileAtomic,
} from '../capture/checkpoint.ts';
import type { CaptureBundle, CaptureScreen } from '../capture/types.ts';
import { writeLessonAtomic } from './lessonLock.ts';
import { hasDotSegment, isInsideRoot } from './safePath.ts';

export class RecoveryHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RecoveryHttpError';
    this.status = status;
  }
}

export type InterruptedCapture = {
  id: string;
  title: string;
  screens: number;
  steps: number;
  capturedAt: string;
  url: string;
};

const CAPTURE_ID = /^[a-z0-9-]{2,48}$/;

export function resolveCaptureDir(capturesDir: string, id: string): string {
  if (!CAPTURE_ID.test(id)) throw new RecoveryHttpError(400, 'Некорректный идентификатор записи');
  const dir = path.resolve(capturesDir, id);
  if (!isInsideRoot(capturesDir, dir) || hasDotSegment(capturesDir, dir)) {
    throw new RecoveryHttpError(400, 'Некорректный идентификатор записи');
  }
  return dir;
}

function assertNoRecording(recordingActive: boolean): void {
  if (recordingActive) {
    throw new RecoveryHttpError(409, 'Пока идёт запись, черновик нельзя восстановить или удалить');
  }
}

function fileInside(root: string, relative: string): string {
  if (!relative || path.isAbsolute(relative)) {
    throw new RecoveryHttpError(400, 'Черновик содержит небезопасный путь к файлу');
  }
  const file = path.resolve(root, relative);
  if (!isInsideRoot(root, file) || hasDotSegment(root, file)) {
    throw new RecoveryHttpError(400, 'Черновик содержит небезопасный путь к файлу');
  }
  return file;
}

function hotspotsFor(screen: CaptureScreen): Hotspot[] {
  const seen = new Set<string>();
  const hotspots: Hotspot[] = [];
  for (const element of screen.elements) {
    if (!element || seen.has(element.hotspotId)) continue;
    const box = element.box;
    if (!box || box.width < 2 || box.height < 2) continue;
    seen.add(element.hotspotId);
    const hotspot: Hotspot = {
      id: element.hotspotId,
      kind: element.kind,
      label: element.label,
      selector: element.selector,
      box,
    };
    if (element.inputType) hotspot.inputType = element.inputType;
    if (element.placeholder) hotspot.placeholder = element.placeholder;
    hotspots.push(hotspot);
  }
  return hotspots;
}

async function screenHtml(
  bundle: CaptureBundle,
  screen: CaptureScreen,
  captureDir: string,
  assetDir: string,
  warnings: string[],
): Promise<string> {
  const freezePath = fileInside(captureDir, screen.frozenHtmlFile);
  try {
    const raw = await readFile(freezePath, 'utf8');
    const localized = await localizeHtml({
      html: raw,
      pageUrl: screen.url,
      captureDir,
      assetDir,
      assets: bundle.assets ?? [],
    });
    if (localized.missingAssets.length) {
      warnings.push(`${screen.id}: не скачано ресурсов ${localized.missingAssets.length}`);
    }
    const marked = applyHotspots(localized.html, screen.elements, screen.url);
    if (marked.missing.length) warnings.push(`${screen.id}: не найден селектор ${marked.missing.join(', ')}`);
    return marked.html;
  } catch {
    warnings.push(`${screen.id}: нет сохранённой вёрстки, урок откроется по снимку экрана`);
    return `<!DOCTYPE html>\n<html><body><img alt="" src="../original/${screen.id}.png"></body></html>`;
  }
}

/** Собирает урок из уже снятых экранов и действий, без повторного запуска браузера. */
export async function buildLessonFromCheckpoint(
  bundle: CaptureBundle,
  captureDir: string,
  lessonsDir: string,
): Promise<Lesson> {
  const lessonDir = path.resolve(lessonsDir, bundle.id);
  if (!CAPTURE_ID.test(bundle.id) || !isInsideRoot(lessonsDir, lessonDir) || hasDotSegment(lessonsDir, lessonDir)) {
    throw new RecoveryHttpError(400, 'Некорректный идентификатор записи');
  }
  const assetDir = path.join(lessonDir, 'assets');
  await mkdir(path.join(lessonDir, 'screens'), { recursive: true });
  await mkdir(path.join(lessonDir, 'original'), { recursive: true });
  await mkdir(assetDir, { recursive: true });
  const warnings = ['Урок восстановлен из незавершённой записи.'];
  const fidelity: ScreenFidelity[] = [];
  for (const screen of bundle.screens) {
    const html = await screenHtml(bundle, screen, captureDir, assetDir, warnings);
    await writeFile(path.join(lessonDir, 'screens', `${screen.id}.html`), html);
    const shotSrc = fileInside(captureDir, screen.screenshotFile);
    const shotDest = path.join(lessonDir, 'original', `${screen.id}.png`);
    try {
      await copyFile(shotSrc, shotDest);
    } catch {
      throw new RecoveryHttpError(400, `В черновике нет снимка экрана ${screen.id}`);
    }
    fidelity.push({
      screenId: screen.id,
      chosen: 'freeze',
      rrwebSimilarity: null,
      freezeSimilarity: null,
      chosenSimilarity: 0,
    });
  }
  const steps = lessonSteps(bundle);
  const preferred = bundle.preferredRender ?? 'auto';
  const defaultRenderMode = preferred === 'dom' ? 'dom' : 'screenshot';
  const matchThreshold = preferred === 'auto'
    ? parseAutoRenderMatchThreshold(bundle.autoRenderMatchThreshold ?? DEFAULT_AUTO_RENDER_MATCH_THRESHOLD)
    : undefined;
  if (preferred !== 'dom') {
    warnings.push('Сходство DOM не пересчитывалось, урок открывается по снимкам экрана.');
  }
  const lesson: Lesson = {
    schemaVersion: 1,
    id: bundle.id,
    title: bundle.title,
    description: bundle.description,
    sourceSite: bundle.sourceSite,
    viewport: bundle.viewport,
    screens: bundle.screens.map((screen) => ({
      id: screen.id,
      title: screen.title,
      url: screen.url,
      html: `screens/${screen.id}.html`,
      screenshot: `original/${screen.id}.png`,
      hotspots: hotspotsFor(screen),
      viewport: screen.viewport,
    })),
    steps,
    meta: {
      generatedAt: new Date().toISOString(),
      generator: 'ui-trainer-capture-recovery',
      stepCount: steps.length,
      manuallyEditedSteps: 0,
      autoStepRatio: steps.length === 0 ? 1 : 1,
      fidelity,
      warnings,
      defaultRenderMode,
      ...(matchThreshold !== undefined ? { autoRenderMatchThreshold: matchThreshold } : {}),
    },
  };
  await writeLessonAtomic(path.join(lessonDir, 'lesson.json'), lesson);
  return lesson;
}

async function safeDirectory(capturesDir: string, id: string): Promise<string> {
  const dir = resolveCaptureDir(capturesDir, id);
  const info = await lstat(dir).catch(() => null);
  if (!info || info.isSymbolicLink() || !info.isDirectory()) {
    throw new RecoveryHttpError(404, 'Незавершённая запись не найдена');
  }
  const realRoot = await realpath(capturesDir);
  const realDir = await realpath(dir);
  if (!isInsideRoot(realRoot, realDir) || hasDotSegment(realRoot, realDir)) {
    throw new RecoveryHttpError(400, 'Некорректный идентификатор записи');
  }
  return dir;
}

export async function listInterruptedCaptures(
  capturesDir: string,
  activeLessonId: string | null,
): Promise<InterruptedCapture[]> {
  let names: string[];
  try {
    const entries = await readdir(capturesDir, { withFileTypes: true });
    names = entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => entry.name);
  } catch {
    return [];
  }
  const items: InterruptedCapture[] = [];
  for (const name of names) {
    if (!CAPTURE_ID.test(name) || name === activeLessonId) continue;
    const dir = path.resolve(capturesDir, name);
    if (!isInsideRoot(capturesDir, dir) || hasDotSegment(capturesDir, dir)) continue;
    const partialPath = path.join(dir, PARTIAL_CAPTURE_FILE);
    const finalPath = path.join(dir, FINAL_CAPTURE_FILE);
    if (await readFinalCapture(finalPath)) {
      await rm(partialPath, { force: true }).catch(() => undefined);
      continue;
    }
    const bundle = await readPartialCheckpoint(partialPath);
    if (!bundle || bundle.id !== name || bundle.screens.length === 0) continue;
    items.push({
      id: name,
      title: bundle.title,
      screens: bundle.screens.length,
      steps: bundle.actions.filter((action) => !action.prelude).length,
      capturedAt: bundle.capturedAt,
      url: bundle.startUrl,
    });
  }
  items.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  return items;
}

export async function discardInterruptedCapture(
  capturesDir: string,
  id: string,
  recordingActive: boolean,
): Promise<void> {
  assertNoRecording(recordingActive);
  const dir = await safeDirectory(capturesDir, id);
  const partialPath = path.join(dir, PARTIAL_CAPTURE_FILE);
  try {
    await readFile(partialPath);
  } catch {
    throw new RecoveryHttpError(404, 'Незавершённая запись не найдена');
  }
  await rm(dir, { recursive: true, force: true });
}

const LESSON_ID = /^[a-z0-9-]{2,48}$/;
const PUBLISHED_MARK = '.studio-published';

function resolveLessonDir(lessonsDir: string, id: string): string {
  if (!LESSON_ID.test(id)) throw new RecoveryHttpError(400, 'Некорректный идентификатор урока');
  const dir = path.resolve(lessonsDir, id);
  if (!isInsideRoot(lessonsDir, dir) || hasDotSegment(lessonsDir, dir)) {
    throw new RecoveryHttpError(400, 'Некорректный идентификатор урока');
  }
  return dir;
}

export async function markLessonPublished(lessonsDir: string, id: string): Promise<void> {
  const dir = resolveLessonDir(lessonsDir, id);
  const mark = path.join(dir, PUBLISHED_MARK);
  if (!isInsideRoot(dir, mark)) throw new RecoveryHttpError(400, 'Некорректный идентификатор урока');
  await writeFile(mark, `${new Date().toISOString()}\n`);
}

export async function isLessonPublished(lessonsDir: string, id: string): Promise<boolean> {
  const dir = resolveLessonDir(lessonsDir, id);
  const mark = path.join(dir, PUBLISHED_MARK);
  if (!isInsideRoot(dir, mark)) return false;
  try {
    await readFile(mark);
    return true;
  } catch {
    return false;
  }
}

/** Переносит каталог урока в корзину восстановления, не удаляя файлы. */
export async function moveLessonToRecovery(lessonsDir: string, id: string): Promise<string> {
  const source = resolveLessonDir(lessonsDir, id);
  const trashRoot = path.resolve(lessonsDir, '.recovery');
  if (!isInsideRoot(lessonsDir, trashRoot)) {
    throw new RecoveryHttpError(400, 'Некорректный каталог восстановления');
  }
  await mkdir(trashRoot, { recursive: true });
  const dest = path.join(trashRoot, `${id}-${Date.now()}`);
  if (!isInsideRoot(trashRoot, dest)) {
    throw new RecoveryHttpError(400, 'Некорректный каталог восстановления');
  }
  await rename(source, dest);
  return dest;
}

export async function restoreInterruptedCapture(input: {
  capturesDir: string;
  lessonsDir: string;
  id: string;
  recordingActive: boolean;
}): Promise<Lesson> {
  assertNoRecording(input.recordingActive);
  const dir = await safeDirectory(input.capturesDir, input.id);
  const partialPath = path.join(dir, PARTIAL_CAPTURE_FILE);
  const finalPath = path.join(dir, FINAL_CAPTURE_FILE);
  if (await readFinalCapture(finalPath)) {
    throw new RecoveryHttpError(409, 'Запись уже завершена');
  }
  const bundle = await readPartialCheckpoint(partialPath);
  if (!bundle || bundle.id !== input.id) {
    throw new RecoveryHttpError(404, 'Незавершённая запись не найдена');
  }
  const lesson = await buildLessonFromCheckpoint(bundle, dir, input.lessonsDir);
  await writeFileAtomic(finalPath, JSON.stringify(bundle, null, 2));
  await rm(partialPath, { force: true }).catch(() => undefined);
  await writeCatalog(input.lessonsDir);
  return lesson;
}
