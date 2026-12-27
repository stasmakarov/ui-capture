type ShadowHelper = (el: Element) => ShadowRoot | null;

type ChromeDom = {
  openOrClosedShadowRoot?: (element: Element) => ShadowRoot | null;
};

type TrainerWindow = Window & {
  __trainerShadowRoot?: ShadowHelper;
  chrome?: { dom?: ChromeDom };
};

const hooked = new WeakSet<Window>();
const rootsByWindow = new WeakMap<Window, WeakMap<Element, ShadowRoot>>();

function rootsFor(view: Window): WeakMap<Element, ShadowRoot> {
  let roots = rootsByWindow.get(view);
  if (!roots) {
    roots = new WeakMap();
    rootsByWindow.set(view, roots);
  }
  return roots;
}

function chromeShadowRoot(el: Element): ShadowRoot | null {
  const hosts: Array<ChromeDom | undefined> = [];
  try {
    hosts.push((globalThis as unknown as TrainerWindow).chrome?.dom);
  } catch {
    /* страница без chrome */
  }
  try {
    const view = el.ownerDocument?.defaultView as TrainerWindow | null;
    hosts.push(view?.chrome?.dom);
  } catch {
    /* чужое окно */
  }
  for (const api of hosts) {
    if (!api || typeof api.openOrClosedShadowRoot !== 'function') continue;
    try {
      const root = api.openOrClosedShadowRoot(el);
      if (root) return root;
    } catch {
      /* API недоступен в этом мире */
    }
  }
  return null;
}

/** Открытый или закрытый shadow root. Не меняет `el.shadowRoot` для кода страницы. */
export function shadowRootOf(el: Element): ShadowRoot | null {
  try {
    if (el.shadowRoot) return el.shadowRoot;
  } catch {
    /* закрытый корень или чужой документ */
  }
  try {
    const view = el.ownerDocument?.defaultView;
    if (view) {
      const cached = rootsFor(view).get(el);
      if (cached) return cached;
      const helper = (view as TrainerWindow).__trainerShadowRoot;
      if (typeof helper === 'function' && helper !== shadowRootOf) {
        const found = helper(el);
        if (found) return found;
      }
    }
  } catch {
    /* cross-origin document */
  }
  return chromeShadowRoot(el);
}

/**
 * Перехватывает `attachShadow`, чтобы закрытые корни оставались доступны рекордеру.
 * Вызов нужно сделать до скриптов страницы. Семантика `el.shadowRoot` не меняется.
 */
export function installShadowRootHook(view: Window = window): void {
  if (!view || hooked.has(view)) return;
  const proto = (view as Window & { Element?: typeof Element }).Element?.prototype
    ?? (typeof Element !== 'undefined' ? Element.prototype : undefined);
  if (!proto || typeof proto.attachShadow !== 'function') return;
  hooked.add(view);
  const original = proto.attachShadow;
  const roots = rootsFor(view);
  proto.attachShadow = function attachShadow(this: Element, init: ShadowRootInit): ShadowRoot {
    const root = original.call(this, init);
    roots.set(this, root);
    return root;
  };
  try {
    Object.defineProperty(view, '__trainerShadowRoot', {
      configurable: true,
      enumerable: false,
      writable: false,
      value: ((el: Element) => shadowRootOf(el)) satisfies ShadowHelper,
    });
  } catch {
    (view as TrainerWindow).__trainerShadowRoot = (el) => shadowRootOf(el);
  }
}

if (typeof window !== 'undefined' && typeof Element !== 'undefined') {
  try {
    installShadowRootHook(window);
  } catch {
    /* среда без DOM */
  }
}
