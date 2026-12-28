import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { chromium, type Browser, type BrowserContext, type Frame, type Page } from 'playwright';
import { recorderHelperSource } from './domInteractive.ts';
import {
  adjustFrameReport,
  evaluateInFrames,
  freezePage,
  listPageInteractive,
  setBaselineInFrames,
  snapshotPage,
} from './frameCapture.ts';
import { explainLaunchError, explainOpenError } from './errors.ts';
import { loadInpageScript } from './inpageBundle.ts';
import { readPageScroll } from '../../shared/frozenDom.ts';
import { collectScreenFingerprint } from './screenFingerprint.ts';
import { waitForScreenStable } from './screenStable.ts';
import { parseAutoRenderMatchThreshold } from '../../shared/lesson.ts';
import type { CaptureAction, CaptureBundle, CaptureScreen, DescribedElement, SavedAsset } from './types.ts';
import { CheckpointStore, discardUnstartedCapture, scheduleCheckpoint } from './checkpoint.ts';
import { removeScreenFiles, shouldRecaptureAfterUndo, undoLastAction } from './undo.ts';

const VIEWPORT = { width: 1280, height: 800 };
const LAUNCH_ARGS = [
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--disable-default-apps',
  '--no-first-run',
  '--disable-breakpad',
];

/** Playwright по умолчанию отключает расширения — для ГОСТ/ЭЦП это ломает плагины. */
export const EXTENSION_DEFAULT_ARGS = [
  '--disable-extensions',
  '--disable-component-extensions-with-background-pages',
];

export function keepBrowserExtensions(options: { persistentProfile?: boolean; executablePath?: string; channel?: string }): boolean {
  if (options.executablePath || options.channel) return true;
  return options.persistentProfile === true;
}

export function recordingLaunchArgs(options: { persistentProfile?: boolean; executablePath?: string; channel?: string }): {
  args: string[];
  ignoreDefaultArgs?: string[];
} {
  if (keepBrowserExtensions(options)) {
    return { args: LAUNCH_ARGS, ignoreDefaultArgs: [...EXTENSION_DEFAULT_ARGS] };
  }
  return { args: LAUNCH_ARGS };
}

export type RecordingTab = { id: string; title: string; url: string };

export function isNoiseRecordingTab(url: string, title: string, hasContentTab: boolean): boolean {
  const href = url.trim().toLowerCase();
  if (
    href.startsWith('chrome://')
    || href.startsWith('chrome-extension://')
    || href.startsWith('devtools://')
    || href.startsWith('edge://')
    || href.startsWith('browser://')
    || href.startsWith('yandex://')
  ) {
    return true;
  }
  const blank = href === '' || href === 'about:blank' || href === 'about:newtab' || href === 'about:newtab/';
  if (blank && hasContentTab) return true;
  if (!title.trim() && blank && hasContentTab) return true;
  return false;
}

function sourceFromStartUrl(url: string): { origin: string; href: string } {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { origin: parsed.origin, href: parsed.href };
    }
  } catch {
    /* стартовый адрес может быть пустым до выбора вкладки */
  }
  return { origin: '', href: url || 'about:blank' };
}

type Reported = {
  id: string;
  type: 'click' | 'fill' | 'select';
  described: DescribedElement;
  value: string;
  text?: string;
  confirm: 'match' | 'enter' | null;
  changedInputs: Array<{ described: DescribedElement; value: string }>;
  href?: string;
};

export const recorderScript = `
(() => {
  if (window.__trainerRecorder) return;
  window.__trainerRecorder = true;
  ${recorderHelperSource()}
  window.__trainerQueue = window.__trainerQueue || [];
  let seq = 0;
  const pageHref = () => {
    try {
      if (window.top && window.top.location) return window.top.location.href;
    } catch {
      /* чужой iframe: Node подставит адрес вкладки */
    }
    return location.href;
  };
  const shadowOf = (el) => {
    if (!el) return null;
    try {
      if (el.shadowRoot) return el.shadowRoot;
    } catch {
      /* закрытый корень */
    }
    try {
      const helper = window.__trainerShadowRoot;
      if (typeof helper === 'function') {
        const found = helper(el);
        if (found) return found;
      }
    } catch {
      /* helper ещё не установлен */
    }
    try {
      const api = window.chrome && window.chrome.dom;
      if (api && typeof api.openOrClosedShadowRoot === 'function') {
        return api.openOrClosedShadowRoot(el);
      }
    } catch {
      /* расширение без chrome.dom */
    }
    return null;
  };
  const push = (payload) => {
    // timeOrigin свой у каждого документа: после перехода и в новой вкладке номера не повторяются
    payload.id = String(Math.round(performance.timeOrigin)) + '-' + (++seq);
    payload.href = pageHref();
    window.__trainerQueue.push(payload);
    const report = window.__trainerReport;
    if (typeof report === 'function') void report(payload);
  };
  const isPassword = (el) => {
    if (!el || el.tagName !== 'INPUT') return false;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') return true;
    const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
    return autocomplete.includes('current-password') || autocomplete.includes('new-password');
  };
  const forEachField = (visit) => {
    const seen = new Set();
    const walk = (scope) => {
      if (!scope || seen.has(scope)) return;
      seen.add(scope);
      let controls = [];
      try {
        controls = [...scope.querySelectorAll('input, textarea, select')];
      } catch {
        controls = [];
      }
      for (const el of controls) visit(el);
      let all = [];
      try {
        all = [...scope.querySelectorAll('*')];
      } catch {
        return;
      }
      for (const el of all) {
        try {
          const shadow = shadowOf(el);
          if (shadow) walk(shadow);
        } catch {
          /* нет доступа к shadow */
        }
        if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') continue;
        try {
          const doc = el.contentDocument;
          if (doc && doc.documentElement) {
            if (doc.defaultView) void doc.defaultView.location.href;
            walk(doc);
          }
        } catch {
          /* cross-origin iframe пишет свои события сам */
        }
      }
    };
    walk(document);
  };
  const composedTarget = (event) => {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    for (const node of path) {
      if (node instanceof Element) return node;
    }
    return event.target instanceof Element ? event.target : null;
  };
  const fromClosedShadow = (event) => {
    if (event.currentTarget !== document) return false;
    const first = composedTarget(event);
    if (!first) return false;
    const shadow = shadowOf(first);
    return !!(shadow && shadow.mode === 'closed');
  };
  const closestControl = (start) => {
    const selector = 'a, button, input, select, textarea, [role="tab"], [role="button"]';
    let node = start;
    while (node) {
      if (node instanceof Element) {
        let matched = false;
        try {
          matched = node.matches(selector);
        } catch {
          matched = false;
        }
        if (matched) return node;
        if (node.parentElement) {
          node = node.parentElement;
          continue;
        }
      }
      const root = node.getRootNode ? node.getRootNode() : null;
      if (root instanceof ShadowRoot) {
        node = root.host;
        continue;
      }
      break;
    }
    return null;
  };
  const changedInputs = () => {
    const api = window.__trainer;
    const base = window.__trainerBaseline || {};
    if (!api) return [];
    const found = [];
    forEachField((el) => {
      if (el.tagName === 'SELECT') return;
      if (isPassword(el)) return;
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['button', 'submit', 'checkbox', 'radio', 'hidden', 'image', 'reset', 'file'].includes(type)) return;
      const described = api.describe(el);
      const previous = base[described.hotspotId];
      const value = 'value' in el ? String(el.value) : '';
      if (value !== (previous ? previous.value : '')) found.push({ described, value });
    });
    return found;
  };
  window.__trainerSetBaseline = () => {
    const api = window.__trainer;
    const map = {};
    if (!api) return;
    forEachField((el) => {
      if (isPassword(el)) return;
      const described = api.describe(el);
      map[described.hotspotId] = { value: 'value' in el ? String(el.value) : '' };
    });
    window.__trainerBaseline = map;
  };
  let skipControl = null;
  const onClick = (event) => {
    if (!window.__trainer) return;
    if (fromClosedShadow(event)) return;
    let host = findClickTarget(event);
    if (!host) return;
    // Клик по label синхронно шлёт второй click на связанный контрол — пишем только один.
    if (skipControl && host === skipControl) {
      skipControl = null;
      return;
    }
    if (host.tagName === 'LABEL') {
      const control = controlOfLabel(host);
      if (control) {
        skipControl = control;
        const armed = control;
        queueMicrotask(() => {
          if (skipControl === armed) skipControl = null;
        });
        host = control;
      }
    }
    const type = (host.getAttribute('type') || 'text').toLowerCase();
    const textual = host.tagName === 'TEXTAREA' || (host.tagName === 'INPUT' && !['button', 'submit', 'checkbox', 'radio', 'image', 'reset'].includes(type));
    if (textual || host.tagName === 'SELECT') return;
    push({
      type: 'click',
      described: window.__trainer.describe(host),
      value: '',
      confirm: null,
      changedInputs: changedInputs(),
    });
  };
  const onKeydown = (event) => {
    if (event.key !== 'Enter' || !window.__trainer) return;
    if (fromClosedShadow(event)) return;
    const target = composedTarget(event);
    if (!target) return;
    if (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA') return;
    if (isPassword(target)) return;
    push({
      type: 'fill',
      described: window.__trainer.describe(target),
      value: target.value,
      confirm: 'enter',
      changedInputs: [],
    });
  };
  const onChange = (event) => {
    if (fromClosedShadow(event)) return;
    const start = composedTarget(event);
    if (!start || !window.__trainer) return;
    const found = findClickTarget(event);
    const target = found && found.tagName === 'SELECT' ? found : null;
    if (!target) return;
    const selected = target.options[target.selectedIndex];
    push({
      type: 'select',
      described: window.__trainer.describe(target),
      value: target.value,
      text: selected ? selected.text.trim() : '',
      confirm: null,
      changedInputs: [],
    });
  };
  const bindRoot = (root) => {
    if (!root || root.__trainerBound) return;
    root.__trainerBound = true;
    root.addEventListener('click', onClick, true);
    root.addEventListener('keydown', onKeydown, true);
    root.addEventListener('change', onChange, true);
  };
  const scanClosed = (scope) => {
    if (!scope || !scope.querySelectorAll) return;
    let all = [];
    try {
      all = [...scope.querySelectorAll('*')];
    } catch {
      return;
    }
    for (const el of all) {
      const shadow = shadowOf(el);
      if (!shadow) continue;
      if (shadow.mode === 'closed') bindRoot(shadow);
      scanClosed(shadow);
    }
  };
  bindRoot(document);
  scanClosed(document);
  // Новые узлы не сканируем всем документом: на живой SPA-странице полный
  // querySelectorAll('*') на каждую мутацию вешает вкладку. Смотрим только
  // добавленные элементы и их поддеревья, пачками в простое браузера.
  const pendingAdded = [];
  let flushScheduled = false;
  const NODE_BUDGET = 300;
  const inspectClosed = (el) => {
    let shadow = null;
    try {
      shadow = shadowOf(el);
    } catch {
      shadow = null;
    }
    if (!shadow) return;
    if (shadow.mode === 'closed') bindRoot(shadow);
    scanClosed(shadow);
  };
  const scheduleFlush = () => {
    if (flushScheduled || !pendingAdded.length) return;
    flushScheduled = true;
    const run = () => {
      flushScheduled = false;
      flushAdded();
    };
    try {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 300 });
        return;
      }
    } catch {
      /* нет requestIdleCallback */
    }
    setTimeout(run, 150);
  };
  const flushAdded = () => {
    let budget = NODE_BUDGET;
    while (pendingAdded.length && budget > 0) {
      const node = pendingAdded.shift();
      budget -= 1;
      if (!node || node.nodeType !== 1) continue;
      inspectClosed(node);
      const children = node.children;
      if (!children) continue;
      for (let i = children.length - 1; i >= 0; i -= 1) pendingAdded.push(children[i]);
    }
    if (pendingAdded.length) scheduleFlush();
  };
  const watchClosed = (records) => {
    if (!records || !records.length) return;
    for (let i = 0; i < records.length; i += 1) {
      const added = records[i] && records[i].addedNodes;
      if (!added) continue;
      for (let j = 0; j < added.length; j += 1) {
        const node = added[j];
        if (node && node.nodeType === 1) pendingAdded.push(node);
      }
    }
    scheduleFlush();
  };
  if (!window.__trainerClosedObserver) {
    try {
      const observer = new MutationObserver(watchClosed);
      observer.observe(document.documentElement || document, { childList: true, subtree: true });
      window.__trainerClosedObserver = observer;
    } catch {
      /* нет MutationObserver */
    }
  }
  const attach = Element.prototype.attachShadow;
  if (typeof attach === 'function' && !attach.__trainerRecorderHook) {
    const wrapped = function (init) {
      const root = attach.call(this, init);
      try {
        if (root && root.mode === 'closed') bindRoot(root);
        scanClosed(root);
      } catch {
        /* корень уже снят */
      }
      return root;
    };
    wrapped.__trainerRecorderHook = true;
    Element.prototype.attachShadow = wrapped;
  }
})();
`;

type LaunchChoice = {
  headless: boolean;
  channel?: string;
  executablePath?: string;
};

function assetFileName(url: string, contentType: string): string {
  const hash = createHash('sha1').update(url).digest('hex').slice(0, 10);
  let base = 'asset';
  try {
    base = path.basename(new URL(url).pathname).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 48) || 'asset';
  } catch {
    base = 'asset';
  }
  const ext = path.extname(base).toLowerCase();
  const known = ['.css', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.woff', '.woff2', '.ttf', '.otf', '.ico'];
  if (known.includes(ext)) return `${hash}-${base}`;
  if (contentType.includes('css')) return `${hash}-${base}.css`;
  if (contentType.includes('png')) return `${hash}-${base}.png`;
  if (contentType.includes('jpeg')) return `${hash}-${base}.jpg`;
  if (contentType.includes('svg')) return `${hash}-${base}.svg`;
  if (contentType.includes('woff2')) return `${hash}-${base}.woff2`;
  if (contentType.includes('woff')) return `${hash}-${base}.woff`;
  if (contentType.includes('gif')) return `${hash}-${base}.gif`;
  if (contentType.includes('webp')) return `${hash}-${base}.webp`;
  return `${hash}-${base}.bin`;
}

function trackAssets(context: BrowserContext, netDir: string, assets: SavedAsset[]) {
  const inflight = new Set<Promise<void>>();
  const seen = new Set<string>();
  context.on('response', (response) => {
    const resource = response.request().resourceType();
    if (resource !== 'stylesheet' && resource !== 'image' && resource !== 'font') return;
    const url = response.url();
    if (!url.startsWith('http') || seen.has(url)) return;
    seen.add(url);
    const task = (async () => {
      try {
        const body = await response.body();
        const contentType = response.headers()['content-type'] ?? '';
        const file = assetFileName(url, contentType);
        await writeFile(path.join(netDir, file), body);
        assets.push({ url, file, contentType });
      } catch {
        /* тело ответа уже недоступно */
      }
    })();
    inflight.add(task);
    void task.finally(() => inflight.delete(task));
  });
  return async function flushAssets() {
    const pending = [...inflight];
    if (pending.length) await Promise.all(pending);
  };
}

async function launchBrowser(choice: LaunchChoice): Promise<Browser> {
  const launch = recordingLaunchArgs(choice);
  try {
    if (choice.executablePath) {
      return await chromium.launch({
        headless: choice.headless,
        executablePath: choice.executablePath,
        args: launch.args,
        ignoreDefaultArgs: launch.ignoreDefaultArgs,
      });
    }
    if (choice.channel) {
      return await chromium.launch({
        headless: choice.headless,
        channel: choice.channel as 'chrome',
        args: launch.args,
        ignoreDefaultArgs: launch.ignoreDefaultArgs,
      });
    }
    return await chromium.launch({ headless: choice.headless, args: launch.args, ignoreDefaultArgs: launch.ignoreDefaultArgs });
  } catch (error) {
    throw new Error(explainLaunchError(error));
  }
}

type RecordingHost = {
  context: BrowserContext;
  close: () => Promise<void>;
  isConnected: () => boolean;
  onDisconnected: (listener: () => void) => void;
};

async function launchRecordingHost(options: RecordOptions): Promise<RecordingHost> {
  if (options.persistentProfile) {
    const profileDir = options.profileDir;
    if (!profileDir) throw new Error('Не задан каталог профиля браузера');
    try {
      await mkdir(profileDir, { recursive: true });
      const launch = recordingLaunchArgs(options);
      const context = await chromium.launchPersistentContext(profileDir, {
        viewport: VIEWPORT,
        locale: 'ru-RU',
        deviceScaleFactor: 1,
        headless: options.headless,
        channel: options.channel,
        executablePath: options.executablePath,
        args: launch.args,
        ignoreDefaultArgs: launch.ignoreDefaultArgs,
      });
      let open = true;
      context.on('close', () => {
        open = false;
      });
      return {
        context,
        close: async () => {
          if (!open) return;
          open = false;
          await context.close().catch(() => undefined);
        },
        isConnected: () => open,
        onDisconnected: (listener) => {
          context.on('close', () => listener());
        },
      };
    } catch (error) {
      throw new Error(explainLaunchError(error));
    }
  }
  const browser = await launchBrowser(options);
  const context = await browser.newContext({
    viewport: VIEWPORT,
    locale: 'ru-RU',
    deviceScaleFactor: 1,
  });
  return {
    context,
    close: async () => {
      if (browser.isConnected()) await browser.close().catch(() => undefined);
    },
    isConnected: () => browser.isConnected(),
    onDisconnected: (listener) => {
      browser.on('disconnected', () => listener());
    },
  };
}

function isPasswordAutocomplete(autocomplete: string | undefined): boolean {
  const value = autocomplete?.toLowerCase() ?? '';
  return value.includes('current-password') || value.includes('new-password');
}

export function maskPasswordInputValue(
  described: { inputType?: string; autocomplete?: string },
  value: string,
): string {
  if (described.inputType?.toLowerCase() === 'password') return '';
  if (isPasswordAutocomplete(described.autocomplete)) return '';
  return value;
}

function maskRecordedValue(
  stored: { inputType?: string; autocomplete?: string },
  incoming: { inputType?: string; autocomplete?: string },
  value: string,
): string {
  const inputType = [stored.inputType, incoming.inputType].find((item) => item?.toLowerCase() === 'password')
    ?? stored.inputType
    ?? incoming.inputType;
  const autocomplete = [stored.autocomplete, incoming.autocomplete].find((item) => isPasswordAutocomplete(item))
    ?? stored.autocomplete
    ?? incoming.autocomplete;
  return maskPasswordInputValue({ inputType, autocomplete }, value);
}

function logWithoutSecrets(line: string, secrets: string[]): void {
  let safe = line;
  for (const secret of secrets) {
    if (secret) safe = safe.split(secret).join('');
  }
  console.log(safe);
}

async function captureScreen(
  page: Page,
  captureDir: string,
  screenId: string,
  flushAssets: () => Promise<void>,
): Promise<CaptureScreen> {
  await flushAssets();
  await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
  const screenshotFile = `screens/${screenId}.original.png`;
  await page.screenshot({ path: path.join(captureDir, screenshotFile), fullPage: false });
  const scroll = await page.evaluate(readPageScroll).catch(() => ({ x: 0, y: 0 }));
  const elements = await listPageInteractive(page);
  const snapshot = await snapshotPage(page);
  const rrwebFile = `screens/${screenId}.rrweb.json`;
  await writeFile(path.join(captureDir, rrwebFile), JSON.stringify(snapshot));
  const frozen = await freezePage(page);
  const frozenHtmlFile = `screens/${screenId}.freeze.html`;
  await writeFile(path.join(captureDir, frozenHtmlFile), frozen);
  const pageTitle = await page.title();
  await setBaselineInFrames(page);
  return {
    id: screenId,
    title: pageTitle.trim() || `Экран ${screenId.slice(1)}`,
    url: page.url(),
    pageTitle,
    viewport: VIEWPORT,
    scroll,
    screenshotFile,
    rrwebFile,
    frozenHtmlFile,
    elements,
  };
}

async function fingerprint(page: Page): Promise<string> {
  return page.evaluate(collectScreenFingerprint);
}

function remember(screen: CaptureScreen, described: DescribedElement): DescribedElement {
  const existing = screen.elements.find((item) => item.hotspotId === described.hotspotId || item.selector === described.selector);
  if (existing) return existing;
  screen.elements.push(described);
  return described;
}

export type RecordOptions = {
  url: string;
  lessonName: string;
  lessonId: string;
  mode: 'dom' | 'screenshot' | 'auto';
  autoRenderMatchThreshold?: number;
  capturesDir: string;
  headless: boolean;
  channel?: string;
  executablePath?: string;
  /** Не снимать s1 и не писать действия, пока не вызван beginRecording. */
  waitForStart?: boolean;
  /** Запуск через launchPersistentContext. Каталог задаёт только сервер. */
  persistentProfile?: boolean;
  profileDir?: string;
  onReady?: (page: Page) => Promise<void>;
  onAction?: (action: CaptureAction) => void;
  onSession?: (controls: RecordingControls) => void;
};

export type UndoResult = { undone: boolean; removedScreenId: string | null; recapturedScreenId: string | null };

export type RecordingControls = {
  stop: () => Promise<void>;
  setPaused: (paused: boolean) => void;
  undoLast: () => Promise<UndoResult>;
  /** Снимает s1 и включает запись. Повторный вызов ничего не делает. */
  beginRecording: (tabId?: string) => Promise<void>;
  listTabs: () => Promise<RecordingTab[]>;
};

export async function prepareCaptureDir(capturesDir: string, lessonId: string): Promise<string> {
  const captureDir = path.join(capturesDir, lessonId);
  await rm(captureDir, { recursive: true, force: true });
  await mkdir(path.join(captureDir, 'screens'), { recursive: true });
  await mkdir(path.join(captureDir, 'net'), { recursive: true });
  return captureDir;
}

export async function recordInteractive(options: RecordOptions): Promise<string> {
  const captureDir = await prepareCaptureDir(options.capturesDir, options.lessonId);
  const checkpoint = new CheckpointStore(captureDir);
  const netDir = path.join(captureDir, 'net');
  const script = await loadInpageScript();
  const assets: SavedAsset[] = [];
  const host = await launchRecordingHost(options);
  const context = host.context;
  const flushAssets = trackAssets(context, netDir, assets);
  const seen = new Set<string>();
  const pending: Array<Reported & { page: Page }> = [];
  const screens: CaptureScreen[] = [];
  const actions: CaptureAction[] = [];
  const pages = new Set<Page>();
  const pageIds = new WeakMap<Page, string>();
  let pageSeq = 0;
  let current: CaptureScreen | null = null;
  let currentPage: Page | null = null;
  let currentPrint = '';
  let active: Page | null = null;
  let paused = options.waitForStart === true;
  let recordingStarted = false;
  let recordedStart = sourceFromStartUrl(options.url);
  let polling = true;
  let pulls = 0;
  let timer: NodeJS.Timeout | undefined;
  let chain = Promise.resolve();
  let schedule = () => {};
  const bundleNow = (): CaptureBundle => ({
    id: options.lessonId,
    title: options.lessonName,
    description: `Запись ${recordedStart.href}. Пройдите шаги так же, как при записи.`,
    sourceSite: recordedStart.origin,
    startUrl: recordedStart.href,
    viewport: VIEWPORT,
    capturedAt: new Date().toISOString(),
    screens,
    actions,
    assets,
    preferredRender: options.mode,
    ...(options.mode === 'auto'
      ? { autoRenderMatchThreshold: parseAutoRenderMatchThreshold(options.autoRenderMatchThreshold) }
      : {}),
  });
  const saveCheckpoint = () => {
    if (!recordingStarted || screens.length === 0) return;
    try {
      scheduleCheckpoint(checkpoint, true, bundleNow());
    } catch (error) {
      console.error('Не удалось подготовить промежуточную запись', error instanceof Error ? error.message : error);
    }
  };
  let nextScreenSeq = 1;
  const prints = new Map<string, string>();
  const rememberEvent = (from: Page, payload: Reported) => {
    if (!payload?.id || seen.has(payload.id)) return;
    seen.add(payload.id);
    if (paused) return;
    pending.push({ ...payload, page: from });
    active = from;
    schedule();
  };
  await context.exposeBinding('__trainerReport', async (source: { page: Page; frame: Frame }, payload: Reported) => {
    try {
      rememberEvent(source.page, await adjustFrameReport(source.page, source.frame, payload));
    } catch {
      rememberEvent(source.page, payload);
    }
  });
  await context.exposeBinding('__trainerFocus', (source: { page: Page }) => {
    active = source.page;
  });
  await context.addInitScript(script);
  await context.addInitScript(recorderScript);
  await context.addInitScript(`(() => {
    window.addEventListener('focus', () => {
      const mark = window.__trainerFocus;
      if (typeof mark === 'function') void mark();
    });
  })();`);
  const watchPage = (next: Page) => {
    if (pages.has(next)) return;
    pages.add(next);
    pageSeq += 1;
    pageIds.set(next, `tab-${pageSeq}`);
    active = next;
    next.on('framenavigated', (frame) => {
      if (frame === next.mainFrame()) active = next;
    });
    next.on('close', () => {
      pages.delete(next);
      if (active === next) active = [...pages].at(-1) ?? null;
      if (pages.size === 0 && host.isConnected()) void host.close();
    });
  };
  context.on('page', watchPage);
  const page = context.pages()[0] ?? await context.newPage();
  watchPage(page);
  const pullQueue = async (target: Page) => {
    pulls += 1;
    try {
      if (target.isClosed()) return;
      const batches = await Promise.all(target.frames().map(async (frame) => {
        try {
          if (frame.isDetached()) return [] as Reported[];
          const batch = await frame.evaluate(() => {
            const queue = (window as Window & { __trainerQueue?: Reported[] }).__trainerQueue ?? [];
            (window as Window & { __trainerQueue?: Reported[] }).__trainerQueue = [];
            return queue;
          });
          const adjusted: Reported[] = [];
          for (const item of batch) adjusted.push(await adjustFrameReport(target, frame, item));
          return adjusted;
        } catch {
          return [] as Reported[];
        }
      }));
      if (paused || (options.waitForStart === true && !recordingStarted)) return;
      for (const item of batches.flat()) rememberEvent(target, item);
    } finally {
      pulls -= 1;
    }
  };

  const adopt = async (target: Page, options?: { linkPrevious?: boolean }) => {
    if (target.isClosed()) return null;
    await target.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => undefined);
    nextScreenSeq += 1;
    const next = await captureScreen(target, captureDir, `s${nextScreenSeq}`, flushAssets).catch((error: unknown) => {
      console.error('Не удалось снять экран', target.url(), error instanceof Error ? error.message : error);
      return null;
    });
    if (!next) return null;
    screens.push(next);
    const previous = actions[actions.length - 1];
    if (options?.linkPrevious !== false && previous && previous.nextScreenId === null) previous.nextScreenId = next.id;
    current = next;
    currentPage = target;
    currentPrint = await fingerprint(target).catch(() => target.url());
    prints.set(next.id, currentPrint);
    return next;
  };

  const flush = async () => {
    const screensBefore = screens.length;
    const actionsBefore = actions.length;
    for (const target of [...pages]) await pullQueue(target);
    if (!current) return;
    const batch = pending.splice(0);
    if (!batch.length) return;
    for (const event of batch) {
      const href = event.href || (event.page.isClosed() ? current?.url : event.page.url());
      const otherDocument = !!current && !!href && href !== current.url;
      if (otherDocument && !event.page.isClosed()) {
        const stillThere = event.page.url() === href;
        if (stillThere || event.page !== currentPage) await adopt(event.page);
      }
      const screen = current;
      if (!screen) continue;
      const fills = event.type === 'click' ? event.changedInputs : [];
      const secrets: string[] = [];
      for (const input of fills) {
        const described = remember(screen, input.described);
        const value = maskRecordedValue(described, input.described, input.value);
        if (value !== input.value) secrets.push(input.value);
        actions.push({
          screenId: screen.id,
          kind: 'fill',
          confirm: 'match',
          value,
          hotspotId: described.hotspotId,
          selector: described.selector,
          label: described.label,
          box: described.box,
          nextScreenId: null,
          prelude: false,
        });
        logWithoutSecrets(`  ввод «${value}» в «${described.label}»`, secrets);
        options.onAction?.(actions[actions.length - 1]!);
      }
      const described = remember(screen, event.described);
      const value = maskRecordedValue(described, event.described, event.value);
      if (value !== event.value) secrets.push(event.value);
      const selectText = event.type === 'select' ? (event.text ?? '') : undefined;
      actions.push({
        screenId: screen.id,
        kind: event.type === 'fill' ? 'fill' : event.type === 'select' ? 'select' : 'click',
        confirm: event.type === 'fill' ? event.confirm : null,
        value,
        ...(selectText !== undefined ? { text: selectText } : {}),
        hotspotId: described.hotspotId,
        selector: described.selector,
        label: described.label,
        box: described.box,
        nextScreenId: null,
        prelude: false,
      });
      logWithoutSecrets(`  ${event.type} «${described.label}»`, secrets);
      options.onAction?.(actions[actions.length - 1]!);
    }
    const target = currentPage && !currentPage.isClosed() ? currentPage : active;
    if (target && !target.isClosed()) {
      await waitForScreenStable(target).catch(() => undefined);
      const after = await fingerprint(target).catch(() => currentPrint);
      if (after !== currentPrint) await adopt(target);
    }
    if (screens.length !== screensBefore || actions.length !== actionsBefore) saveCheckpoint();
    if (pending.length) schedule();
  };

  schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      chain = chain.then(() => flush()).catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : error);
      });
    }, 500);
  };

  const poll = setInterval(() => {
    if (!polling) return;
    void (async () => {
      for (const target of [...pages]) await pullQueue(target);
    })().catch(() => undefined);
  }, 250);

  const settlePulls = async () => {
    polling = false;
    for (let i = 0; i < 50 && pulls > 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  const discardQueues = async () => {
    pending.length = 0;
    for (const target of [...pages]) {
      if (target.isClosed()) continue;
      await evaluateInFrames(target, () => {
        const queue = (window as Window & { __trainerQueue?: unknown[] }).__trainerQueue;
        if (queue) queue.length = 0;
      }).catch(() => undefined);
    }
  };

  const focusedOpenPage = async (): Promise<Page | null> => {
    const open = [...pages].filter((item) => !item.isClosed());
    for (const item of [...open].reverse()) {
      const focused = await item.evaluate(() => document.hasFocus()).catch(() => false);
      if (focused) return item;
    }
    if (active && !active.isClosed()) return active;
    return open.at(-1) ?? null;
  };

  const captureStartScreen = async (target: Page) => {
    const screen = await captureScreen(target, captureDir, 's1', flushAssets);
    screens.push(screen);
    current = screen;
    currentPage = target;
    currentPrint = await fingerprint(target).catch(() => target.url());
    prints.set(screen.id, currentPrint);
    recordedStart = sourceFromStartUrl(target.url() || recordedStart.href);
    console.log(`Стартовый экран: «${screen.title}»`);
  };

  const listTabs = async (): Promise<RecordingTab[]> => {
    const open = [...pages].filter((item) => !item.isClosed());
    const described: RecordingTab[] = [];
    for (const item of open) {
      const id = pageIds.get(item);
      if (!id) continue;
      const url = item.url();
      const title = await item.title().catch(() => '');
      described.push({ id, title: title.trim(), url });
    }
    const hasContentTab = described.some((tab) => {
      const href = tab.url.trim().toLowerCase();
      return href !== '' && href !== 'about:blank' && href !== 'about:newtab' && href !== 'about:newtab/'
        && !href.startsWith('chrome://')
        && !href.startsWith('chrome-extension://')
        && !href.startsWith('devtools://')
        && !href.startsWith('browser://')
        && !href.startsWith('yandex://');
    });
    return described.filter((tab) => !isNoiseRecordingTab(tab.url, tab.title, hasContentTab));
  };

  const pageByTabId = (tabId: string): Page | null => {
    for (const item of pages) {
      if (!item.isClosed() && pageIds.get(item) === tabId) return item;
    }
    return null;
  };

  const beginRecording = (tabId?: string): Promise<void> => {
    const run = async () => {
      if (recordingStarted) return;
      await settlePulls();
      try {
        const selected = tabId?.trim() ? pageByTabId(tabId.trim()) : null;
        if (tabId?.trim() && !selected) throw new Error('Выбранная вкладка уже закрыта. Обновите список и выберите другую.');
        const target = selected ?? await focusedOpenPage();
        if (!target) throw new Error('Браузер закрыт до начала записи');
        await target.bringToFront().catch(() => undefined);
        await discardQueues();
        await captureStartScreen(target);
        recordingStarted = true;
        saveCheckpoint();
        await discardQueues();
        paused = false;
      } finally {
        polling = true;
      }
    };
    const task = chain.then(run);
    chain = task.then(() => undefined, () => undefined);
    return task;
  };

  try {
    const startUrl = options.url.trim() || 'about:blank';
    try {
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch (error) {
      throw new Error(explainOpenError(error, startUrl));
    }
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
    if (!options.waitForStart) {
      await captureStartScreen(page);
      recordingStarted = true;
      saveCheckpoint();
      if (pending.length) schedule();
    }
    options.onSession?.({
      stop: async () => {
        await host.close();
      },
      setPaused: (value) => {
        paused = value;
      },
      undoLast: () => {
        const run = async (): Promise<UndoResult> => {
          for (const target of [...pages]) await pullQueue(target);
          await flush();
          const result = undoLastAction(actions, screens);
          if (!result.undone) return { undone: false, removedScreenId: null, recapturedScreenId: null };
          actions.length = 0;
          actions.push(...result.actions);
          if (result.removedScreen) {
            screens.length = 0;
            screens.push(...result.screens);
            await removeScreenFiles(captureDir, result.removedScreen);
            prints.delete(result.removedScreen.id);
            current = screens.at(-1) ?? null;
            const target = currentPage && !currentPage.isClosed() ? currentPage : active;
            let recapturedScreenId: string | null = null;
            if (current && target && !target.isClosed()) {
              currentPage = target;
              currentPrint = prints.get(current.id) ?? currentPrint;
              await setBaselineInFrames(target).catch(() => undefined);
              const livePrint = await fingerprint(target).catch(() => target.url());
              if (shouldRecaptureAfterUndo(currentPrint, livePrint)) {
                const recaptured = await adopt(target, { linkPrevious: false });
                recapturedScreenId = recaptured?.id ?? null;
              }
            }
            saveCheckpoint();
            return { undone: true, removedScreenId: result.removedScreen.id, recapturedScreenId };
          }
          saveCheckpoint();
          return { undone: true, removedScreenId: null, recapturedScreenId: null };
        };
        const queued = chain.then(run);
        chain = queued.then(() => undefined, () => undefined);
        return queued;
      },
      beginRecording,
      listTabs,
    });

    const finished = new Promise<void>((resolve) => {
      host.onDisconnected(() => resolve());
    });
    const onSigint = () => {
      console.log('\nОстанавливаю запись…');
      void host.close();
    };
    process.on('SIGINT', onSigint);
    if (options.onReady) await options.onReady(page);
    if (host.isConnected()) await finished;
    process.off('SIGINT', onSigint);
    if (timer) clearTimeout(timer);
    timer = undefined;
    await chain.catch(() => undefined);
    await flush().catch(() => undefined);
  } finally {
    clearInterval(poll);
    await flushAssets().catch(() => undefined);
    if (host.isConnected()) await host.close();
  }

  if (!recordingStarted) {
    await discardUnstartedCapture(captureDir, checkpoint);
    return captureDir;
  }
  if (!current || screens.length === 0) {
    await checkpoint.abandon();
    throw new Error('Не удалось сохранить ни одного экрана');
  }
  await checkpoint.finalize(bundleNow());
  console.log(`Запись сохранена: ${screens.length} экранов, ${actions.length} действий, ${assets.length} ресурсов`);
  return captureDir;
}

export function lessonIdFromName(name: string): string {
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (ascii.length >= 2) return ascii.slice(0, 48);
  return `urok-${createHash('sha1').update(name).digest('hex').slice(0, 8)}`;
}
