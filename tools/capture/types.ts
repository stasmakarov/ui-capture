import type { PageScroll } from '../../shared/frozenDom.ts';

export type Box = { x: number; y: number; width: number; height: number };

export type HotspotKind =
  | 'input'
  | 'textarea'
  | 'select'
  | 'button'
  | 'link'
  | 'tab'
  | 'clickable';

export type DescribedElement = {
  hotspotId: string;
  selector: string;
  kind: HotspotKind;
  label: string;
  box: Box;
  inputType?: string;
  placeholder?: string;
  autocomplete?: string;
};

export type CaptureScreen = {
  id: string;
  title: string;
  url: string;
  pageTitle: string;
  viewport: { width: number; height: number };
  /** Смещение окна на момент снимка. В старых записях поля нет. */
  scroll?: PageScroll;
  screenshotFile: string;
  rrwebFile: string;
  frozenHtmlFile: string;
  elements: DescribedElement[];
};

export type CaptureAction = {
  screenId: string;
  kind: 'fill' | 'click' | 'press' | 'select';
  confirm: 'match' | 'enter' | null;
  /** Для select — value опции. В старых записях без text здесь видимый текст. */
  value: string;
  /** Для select — видимый текст опции. */
  text?: string;
  hotspotId: string;
  selector: string;
  label: string;
  box: Box;
  nextScreenId: string | null;
  prelude: boolean;
};

export type SavedAsset = {
  url: string;
  file: string;
  contentType: string;
};

export type CaptureBundle = {
  id: string;
  title: string;
  description: string;
  sourceSite: string;
  startUrl: string;
  viewport: { width: number; height: number };
  capturedAt: string;
  screens: CaptureScreen[];
  actions: CaptureAction[];
  assets: SavedAsset[];
  preferredRender?: 'dom' | 'screenshot' | 'auto';
  /** Порог среднего сходства (0–100 %) для режима auto при сборке урока. */
  autoRenderMatchThreshold?: number;
};
