import { useEffect, useState } from 'react';
import { embeddedPack } from '@embedded';
import type { Mode } from '../../shared/lesson.ts';
import { LessonPlayer, PlayerBanner } from './LessonPlayer.tsx';
import { InlineSource, type LessonSource } from './lessonSource.ts';

type CatalogItem = {
  id: string;
  title: string;
  description: string;
  sourceSite: string;
  screens: number;
  steps: number;
  autoStepRatio: number;
};

export default function App() {
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(embeddedPack?.catalog ?? null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [source, setSource] = useState<LessonSource | null>(null);
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('try');

  useEffect(() => {
    const playId = new URLSearchParams(window.location.search).get('play');
    if (playId) openLesson(playId);
  }, []);

  useEffect(() => {
    if (embeddedPack) return;
    let cancelled = false;
    fetch('/lessons/index.json')
      .then(async (response) => {
        if (!response.ok) throw new Error('Каталог уроков не найден');
        return response.json() as Promise<CatalogItem[]>;
      })
      .then((items) => {
        if (!cancelled) setCatalog(items);
      })
      .catch((error: unknown) => {
        if (!cancelled) setCatalogError(error instanceof Error ? error.message : 'Не удалось загрузить каталог');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function openLesson(id: string) {
    setLessonError(null);
    const packed = embeddedPack?.lessons.find((item) => item.lesson.id === id);
    if (packed) {
      setSource(new InlineSource({
        lesson: packed.lesson,
        documents: packed.documents,
        screenshots: packed.screenshots,
      }));
      return;
    }
    setSource(new InlineSource({ lessonId: id }));
  }

  if (source) {
    return (
      <LessonPlayer
        source={source}
        initialMode={mode}
        onModeChange={setMode}
        onExit={() => setSource(null)}
        onLoadError={(message) => {
          setLessonError(message);
          setSource(null);
        }}
      />
    );
  }

  return (
    <div className="app">
      <PlayerBanner title="Каталог записанных уроков" />
      <Catalog
        items={catalog}
        error={lessonError || catalogError}
        onOpen={openLesson}
      />
    </div>
  );
}

function Catalog({
  items,
  error,
  onOpen,
}: {
  items: CatalogItem[] | null;
  error: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <main className="catalog">
      <div className="catalog-lead">
        <h1>Уроки из записи экрана</h1>
        <p>Каждый урок собран автоматически: снимок страниц, действия и те же шаги для режимов «разметка» и «скриншот».</p>
      </div>
      {error && <p className="banner-error">{error}</p>}
      {!items && !error && <p className="muted">Загрузка каталога…</p>}
      {items && items.length === 0 && <p className="muted">Записанных уроков пока нет.</p>}
      <div className="cards">
        {items?.map((item) => (
          <article key={item.id} className="card">
            <p className="site">{hostOf(item.sourceSite)}</p>
            <h2>{item.title}</h2>
            <p>{item.description}</p>
            <p className="meta">{plural(item.screens, 'экран', 'экрана', 'экранов')} · {plural(item.steps, 'шаг', 'шага', 'шагов')} · автосборка {Math.round(item.autoStepRatio * 100)}%</p>
            <button type="button" onClick={() => onOpen(item.id)}>Открыть урок</button>
          </article>
        ))}
      </div>
    </main>
  );
}

function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${few}`;
  return `${count} ${many}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
