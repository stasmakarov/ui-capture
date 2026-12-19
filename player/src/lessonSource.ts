import { migrateLesson, type Lesson, type LessonScreen } from '../../shared/lesson.ts';
import { joinUrl, looksLikeHtml, rewriteHtmlAssetUrls } from './htmlAssets.ts';

export type LessonSource = {
  loadLesson(): Promise<Lesson>;
  resolveAssetUrl(relativePath: string): string;
  loadScreenHtml(screen: LessonScreen): Promise<string | null>;
};

export type InlineSourceOptions = {
  lesson?: unknown;
  lessonId?: string;
  documents?: Record<string, string>;
  screenshots?: Record<string, string>;
  /** База локальных файлов урока. По умолчанию `/lessons/{lessonId}`. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

export type HttpSourceOptions = {
  apiBaseUrl: string;
  lessonVersionId: string;
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** За сколько секунд до `exp` обновлять подпись. */
  refreshSkewSec?: number;
};

type AssetToken = {
  uid: string;
  exp: number;
  sig: string;
};

const DEFAULT_REFRESH_SKEW_SEC = 60;

export function apiOrigin(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/api/v1') ? trimmed.slice(0, -'/api/v1'.length) : trimmed;
}

export function encodeAssetPath(relativePath: string): string {
  return relativePath
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export class InlineSource implements LessonSource {
  private readonly options: InlineSourceOptions;
  private lesson: Lesson | null = null;
  private readonly screenshotsByPath = new Map<string, string>();

  constructor(options: InlineSourceOptions = {}) {
    this.options = options;
    if (options.lesson) {
      this.lesson = migrateLesson(options.lesson);
      this.indexScreenshots(this.lesson);
    }
  }

  async loadLesson(): Promise<Lesson> {
    if (this.lesson) return this.lesson;
    const packed = readWindowLesson();
    if (packed) {
      this.lesson = migrateLesson(packed);
      this.indexScreenshots(this.lesson);
      return this.lesson;
    }
    const lessonId = this.options.lessonId;
    if (!lessonId) throw new Error('Урок не найден');
    const response = await this.fetchImpl()(joinUrl(this.baseUrl(lessonId), 'lesson.json'));
    if (!response.ok) throw new Error('Урок не найден');
    this.lesson = migrateLesson(await response.json());
    this.indexScreenshots(this.lesson);
    return this.lesson;
  }

  resolveAssetUrl(relativePath: string): string {
    if (!relativePath) return relativePath;
    if (/^(data:|blob:|https?:|\/\/)/i.test(relativePath)) return relativePath;
    const mapped = this.screenshotsByPath.get(relativePath) ?? this.options.screenshots?.[relativePath];
    if (mapped) return mapped;
    const lessonId = this.lesson?.id ?? this.options.lessonId;
    if (!lessonId && !this.options.baseUrl) return relativePath;
    return joinUrl(this.baseUrl(lessonId ?? ''), relativePath);
  }

  async loadScreenHtml(screen: LessonScreen): Promise<string | null> {
    const inline = this.options.documents?.[screen.id];
    if (inline) return inline;
    if (!screen.html) return null;
    if (looksLikeHtml(screen.html)) return screen.html;
    const url = this.resolveAssetUrl(screen.html);
    const response = await this.fetchImpl()(url);
    if (!response.ok) return null;
    const html = await response.text();
    return rewriteHtmlAssetUrls(html, screen.html, (path) => this.resolveAssetUrl(path));
  }

  private indexScreenshots(lesson: Lesson): void {
    const shots = this.options.screenshots;
    if (!shots) return;
    for (const screen of lesson.screens) {
      const data = shots[screen.id] ?? shots[screen.screenshot];
      if (data) this.screenshotsByPath.set(screen.screenshot, data);
    }
  }

  private baseUrl(lessonId: string): string {
    return this.options.baseUrl ?? `/lessons/${lessonId}`;
  }

  private fetchImpl(): typeof fetch {
    return this.options.fetchImpl ?? fetch;
  }
}

export class HttpSource implements LessonSource {
  private readonly apiBaseUrl: string;
  private readonly lessonVersionId: string;
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly refreshSkewSec: number;
  private lesson: Lesson | null = null;
  private etag: string | null = null;
  private token: AssetToken | null = null;

  constructor(options: HttpSourceOptions) {
    this.apiBaseUrl = apiOrigin(options.apiBaseUrl);
    this.lessonVersionId = options.lessonVersionId;
    this.getAccessToken = options.getAccessToken;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.now = options.now ?? (() => Date.now());
    this.refreshSkewSec = options.refreshSkewSec ?? DEFAULT_REFRESH_SKEW_SEC;
  }

  async loadLesson(): Promise<Lesson> {
    const headers = await this.authHeaders();
    if (this.etag) headers.set('If-None-Match', this.etag);
    const response = await this.fetchImpl(this.contentUrl(), { headers });
    if (response.status === 304) {
      if (!this.lesson) throw new Error('Нет сохранённого урока для ответа 304');
      this.captureTokenFromHeaders(response.headers);
      await this.ensureAssetToken();
      return this.lesson;
    }
    if (!response.ok) throw new Error('Не удалось загрузить урок');
    const etag = response.headers.get('ETag');
    if (etag) this.etag = etag;
    this.captureTokenFromHeaders(response.headers);
    this.lesson = migrateLesson(await response.json());
    await this.ensureAssetToken();
    return this.lesson;
  }

  resolveAssetUrl(relativePath: string): string {
    if (!relativePath) return relativePath;
    if (/^(data:|blob:|https?:|\/\/)/i.test(relativePath)) return relativePath;
    if (!this.token) {
      throw new Error('Подпись файлов урока ещё не получена');
    }
    const path = encodeAssetPath(relativePath);
    const query = `uid=${encodeURIComponent(this.token.uid)}&exp=${this.token.exp}&sig=${encodeURIComponent(this.token.sig)}`;
    return `${this.apiBaseUrl}/api/v1/lesson-versions/${this.lessonVersionId}/files/${path}?${query}`;
  }

  async loadScreenHtml(screen: LessonScreen): Promise<string | null> {
    await this.ensureAssetToken();
    if (!screen.html) return null;
    if (looksLikeHtml(screen.html)) {
      return rewriteHtmlAssetUrls(screen.html, 'screens/index.html', (path) => this.resolveAssetUrl(path));
    }
    const response = await this.fetchImpl(this.resolveAssetUrl(screen.html));
    if (!response.ok) return null;
    const html = await response.text();
    return rewriteHtmlAssetUrls(html, screen.html, (path) => this.resolveAssetUrl(path));
  }

  async ensureAssetToken(): Promise<void> {
    if (this.token && !this.tokenNeedsRefresh(this.token)) return;
    const headers = await this.authHeaders();
    const response = await this.fetchImpl(
      `${this.apiBaseUrl}/api/v1/lesson-versions/${this.lessonVersionId}/asset-token`,
      { headers },
    );
    if (!response.ok) throw new Error('Не удалось обновить подпись файлов урока');
    const body = await response.json() as { uid?: string; exp?: number; sig?: string; token?: string };
    const uid = typeof body.uid === 'string' ? body.uid : '';
    const sig = typeof body.sig === 'string' ? body.sig : (typeof body.token === 'string' ? body.token : '');
    const exp = typeof body.exp === 'number' ? body.exp : Number(body.exp);
    if (!uid || !sig || !Number.isFinite(exp)) throw new Error('Некорректная подпись файлов урока');
    this.token = { uid, exp, sig };
  }

  private tokenNeedsRefresh(token: AssetToken): boolean {
    const nowSec = Math.floor(this.now() / 1000);
    return token.exp - nowSec <= this.refreshSkewSec;
  }

  private captureTokenFromHeaders(headers: Headers): void {
    const sig = headers.get('X-Asset-Token');
    const expRaw = headers.get('X-Asset-Token-Exp');
    const uid = headers.get('X-Asset-User');
    if (!sig || !expRaw || !uid) return;
    const exp = Number(expRaw);
    if (!Number.isFinite(exp)) return;
    this.token = { uid, exp, sig };
  }

  private contentUrl(): string {
    return `${this.apiBaseUrl}/api/v1/lesson-versions/${this.lessonVersionId}/content`;
  }

  private async authHeaders(): Promise<Headers> {
    const token = await this.getAccessToken();
    const headers = new Headers();
    headers.set('Authorization', `Bearer ${token}`);
    return headers;
  }
}

function readWindowLesson(): unknown | null {
  if (typeof window === 'undefined') return null;
  const value = (window as Window & { __LESSON__?: unknown }).__LESSON__;
  return value ?? null;
}
