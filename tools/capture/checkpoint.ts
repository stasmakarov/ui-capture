import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CaptureAction, CaptureBundle, CaptureScreen } from './types.ts';

/** Черновик, который остаётся, если запись оборвалась. */
export const PARTIAL_CAPTURE_FILE = 'capture.partial.json';
export const FINAL_CAPTURE_FILE = 'capture.json';

export type AtomicWriter = (file: string, body: string) => Promise<void>;

/**
 * Пишет файл через временный сосед и rename: читатель видит либо старое содержимое, либо новое целиком.
 * `onStaged` вызывается после записи временного файла и до подмены — для проверки атомарности.
 */
export async function writeFileAtomic(file: string, body: string, onStaged?: (tmp: string) => Promise<void>): Promise<void> {
  const dir = path.dirname(file);
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  await mkdir(dir, { recursive: true });
  await writeFile(tmp, body);
  try {
    if (onStaged) await onStaged(tmp);
    await rename(tmp, file);
  } catch (error) {
    if (onStaged) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
    await writeFile(file, body);
    await rm(tmp, { force: true }).catch(() => undefined);
    if (!existsSync(file)) throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isViewport(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return typeof value.width === 'number' && typeof value.height === 'number';
}

function isScreen(value: unknown): value is CaptureScreen {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string'
    && typeof value.title === 'string'
    && typeof value.url === 'string'
    && typeof value.screenshotFile === 'string'
    && typeof value.frozenHtmlFile === 'string'
    && typeof value.rrwebFile === 'string'
    && typeof value.pageTitle === 'string'
    && Array.isArray(value.elements)
    && isViewport(value.viewport);
}

function isAction(value: unknown): value is CaptureAction {
  if (!isRecord(value)) return false;
  return typeof value.screenId === 'string'
    && (value.kind === 'fill' || value.kind === 'click' || value.kind === 'press' || value.kind === 'select')
    && typeof value.hotspotId === 'string'
    && typeof value.selector === 'string'
    && typeof value.label === 'string'
    && typeof value.value === 'string'
    && (value.confirm === null || value.confirm === 'match' || value.confirm === 'enter')
    && (value.prelude === true || value.prelude === false)
    && isRecord(value.box);
}

/** Разбирает черновик. Битый JSON, чужой статус и пустой список экранов — не черновик. */
export function parsePartialCheckpoint(text: string): CaptureBundle | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.status !== 'partial') return null;
  if (typeof parsed.id !== 'string' || !/^[a-z0-9-]{2,48}$/.test(parsed.id)) return null;
  if (typeof parsed.title !== 'string' || !parsed.title.trim()) return null;
  if (typeof parsed.description !== 'string' || typeof parsed.sourceSite !== 'string') return null;
  if (typeof parsed.startUrl !== 'string' || typeof parsed.capturedAt !== 'string') return null;
  if (!isViewport(parsed.viewport)) return null;
  if (!Array.isArray(parsed.screens) || parsed.screens.length === 0 || !parsed.screens.every(isScreen)) return null;
  if (!Array.isArray(parsed.actions) || !parsed.actions.every(isAction)) return null;
  if (parsed.assets !== undefined && !Array.isArray(parsed.assets)) return null;
  if (
    parsed.preferredRender !== undefined
    && parsed.preferredRender !== 'dom'
    && parsed.preferredRender !== 'screenshot'
    && parsed.preferredRender !== 'auto'
  ) return null;
  const bundle: Record<string, unknown> = { ...parsed };
  delete bundle.status;
  if (!Array.isArray(bundle.assets)) bundle.assets = [];
  return bundle as unknown as CaptureBundle;
}

export async function readPartialCheckpoint(file: string): Promise<CaptureBundle | null> {
  try {
    return parsePartialCheckpoint(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

export async function readFinalCapture(file: string): Promise<boolean> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { status?: unknown; screens?: unknown };
    if (parsed.status === 'partial') return false;
    return Array.isArray(parsed.screens) && parsed.screens.length > 0;
  } catch {
    return false;
  }
}

/**
 * Очередь чекпоинтов: быстрые клики сливаются в одну запись последнего снимка,
 * записи не идут параллельно, сбой диска не роняет запись.
 */
export class CheckpointStore {
  private readonly partialFile: string;
  private readonly finalFile: string;
  private readonly write: AtomicWriter;
  private pendingBody: string | null = null;
  private running = false;
  private closed = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(captureDir: string, write: AtomicWriter = writeFileAtomic) {
    this.partialFile = path.join(captureDir, PARTIAL_CAPTURE_FILE);
    this.finalFile = path.join(captureDir, FINAL_CAPTURE_FILE);
    this.write = write;
  }

  /** Не ждёт диск. Повторный вызов, пока идёт запись, заменяет тело, а не ставит вторую запись. */
  schedule(bundle: CaptureBundle): void {
    if (this.closed) return;
    this.pendingBody = JSON.stringify({ ...bundle, status: 'partial' }, null, 2);
    this.pump();
  }

  /** Дожидается уже поставленных записей. После abandon/finalize новых частичных записей нет. */
  async flush(): Promise<void> {
    while (this.running || (!this.closed && this.pendingBody !== null)) {
      if (!this.running) this.pump();
      await this.chain;
    }
  }

  async abandon(): Promise<void> {
    this.closed = true;
    this.pendingBody = null;
    await this.flush();
  }

  /** Финальный capture.json и удаление маркера черновика. Частичный файл после этого не пишется. */
  async finalize(bundle: CaptureBundle): Promise<void> {
    this.closed = true;
    this.pendingBody = null;
    await this.flush();
    await this.write(this.finalFile, JSON.stringify(bundle, null, 2));
    await rm(this.partialFile, { force: true }).catch(() => undefined);
  }

  private pump(): void {
    if (this.running) return;
    this.running = true;
    this.chain = this.drain();
  }

  private async drain(): Promise<void> {
    try {
      while (!this.closed && this.pendingBody !== null) {
        const body = this.pendingBody;
        this.pendingBody = null;
        try {
          await this.write(this.partialFile, body);
        } catch (error) {
          console.error(
            'Не удалось сохранить промежуточную запись',
            error instanceof Error ? error.message : error,
          );
        }
      }
    } finally {
      this.running = false;
      if (!this.closed && this.pendingBody !== null) this.pump();
    }
  }
}

/** Ставит чекпоинт только после старта записи и хотя бы одного экрана. */
export function scheduleCheckpoint(store: CheckpointStore, started: boolean, bundle: CaptureBundle): void {
  if (!started || bundle.screens.length === 0) return;
  store.schedule(bundle);
}

/** Закрытие до beginRecording: дождаться записи и убрать каталог, не оставляя черновик. */
export async function discardUnstartedCapture(captureDir: string, store: CheckpointStore): Promise<void> {
  await store.abandon();
  await rm(captureDir, { recursive: true, force: true }).catch(() => undefined);
}
