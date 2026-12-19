# Технические требования: генерация урока из видеозаписи экрана

| Параметр | Значение |
| --- | --- |
| **Проект** | UI Trainer / ui-capture |
| **Дата** | 19 декабря 2026 |
| **Статус** | Черновик на согласование |
| **Бизнес-требования** | [docs/lesson-from-video-business-requirements.md](lesson-from-video-business-requirements.md) |
| **Связанные документы** | [lesson-from-screenshots-technical-requirements.md](lesson-from-screenshots-technical-requirements.md), [anonymizer-technical-requirements.md](anonymizer-technical-requirements.md) |

---

## 1. Назначение и трассировка

Документ описывает локальный пайплайн «видео → кадры → урок из скриншотов» (v1), сквозную модель конфиденциальности и контракты под ИИ-помощника (v2). Пайплайн надстраивается над уже реализованным импортом скриншотов (`tools/studio/screenshotLesson.ts`, `POST /api/lessons/from-screenshots`) и не меняет плеер.

| Бизнес-требование | Техническая реализация |
| --- | --- |
| Загрузка MKV/MP4/MOV/WebM | `POST /api/video-sessions` (потоковая загрузка во временный каталог) + `ffprobe` в новом модуле `tools/studio/videoLesson.ts` |
| Один отрезок «от — до» на импорт | Поля `range.startMs/endMs` в `VideoSliceSettings`, `ffmpeg -ss/-to` |
| Обрезка кадра | `crop` фильтр ffmpeg по `settings.crop` |
| Маски заливки/размытия | `drawbox` / `boxblur` через `overlay` в filtergraph |
| Автонарезка на стабильные кадры | Плато-детекция в `tools/studio/videoFrames.ts` по downscaled grayscale кадрам |
| Ревизия кадров | UI `studio/src/NewVideoLesson.tsx` + `VideoFrameReview.tsx`, `GET /api/video-sessions/:id/frame?t=` |
| Передача в редактор скриншотов | `POST /api/video-sessions/:id/lesson` → общий код `createScreenshotLesson()` |
| Конфиденциальность курса/урока | `Course.containsSensitiveData` (platform-backend), `meta.containsSensitiveData` в уроке, `canUseExternalAi()` |
| Исходное видео не экспортируется | Видео хранится вне каталога урока, удаляется при завершении сессии |
| Задел v2 | `meta.importSource` с таймкодами, интерфейс `AiAssistProvider` |

---

## 2. Ключевые решения

1. **Тип урока не меняется:** урок из видео — это урок `meta.sourceKind = 'screenshots'` (плеер, упаковка, `LessonJsonValidator.java` и `isScreenshotOnlyLesson` работают без изменений). Происхождение фиксируется отдельным опциональным объектом `meta.importSource`. Это минимальная ломка: значение `'video'` в `LessonSourceKind` не добавляется (сейчас оно явно отклоняется в `shared/lesson.test.ts`).
2. **Только локально в v1:** `ffmpeg`/`ffprobe` запускаются процессом студии; сетевых вызовов в пайплайне нет.
3. **ffmpeg — внешняя зависимость** с поиском в `PATH`, настройке `ffmpegPath` в `/api/settings` и (для desktop-сборки) бандле в `desktop/`. Без ffmpeg пункт «Из видео» показывает инструкцию по установке.
4. **Обрезка и маски вжигаются в PNG** до импорта; оригинальные кадры в урок не попадают.
5. **Аудио игнорируется** (`-an`), но признак наличия дорожки сохраняется в `importSource.hasAudio`.
6. **Один отрезок на импорт (решено 19.12.2026):** `VideoSliceSettings.range` — единственный отрезок; вопрос о нескольких отрезках закрыт: склейка и разрезка — отдельные операции над уроками, см. [docs/lesson-split-merge-requirements.md](lesson-split-merge-requirements.md).

---

## 3. Модель данных

### 3.1. `lesson-schema/src/lesson.ts` (и реэкспорт `shared/lesson.ts`)

```ts
export interface LessonImportSource {
  kind: 'video';
  fileName: string;            // только имя, без пути
  durationMs: number;
  width: number; height: number; fps: number;
  range: { startMs: number; endMs: number };
  crop?: { x: number; y: number; width: number; height: number };
  masks?: { x: number; y: number; width: number; height: number; style: 'fill' | 'blur' }[];
  hasAudio: boolean;
  frameTimestampsMs: number[]; // по порядку экранов
}

interface LessonMeta {
  // ...существующие поля
  importSource?: LessonImportSource;     // новое, опционально
  containsSensitiveData?: boolean;       // новое, опционально
}
```

- `LESSON_SCHEMA_VERSION = 1` сохраняется; оба поля опциональны.
- В `screens[i]` таймкод дублируется необязательным `screen.sourceTimestampMs` (удобно при перестановке шагов в редакторе).
- `parseLesson()` валидирует типы и диапазоны; `lesson-schema/src/schema.ts` и `lesson.schema.json` получают соответствующие свойства (с учётом `additionalProperties: false`).
- **Приватность метаданных:** при упаковке (`shared/lessonPackage.ts`, `packHtml.ts`) и публикации из `importSource` вырезаются `fileName` и `masks` (могут раскрывать структуру документа); таймкоды и размеры остаются.

### 3.2. Платформа (`platform-backend`)

- `entity/Course.java`: поле `containsSensitiveData` (`Boolean`, колонка `CONTAINS_SENSITIVE_DATA` в `UIC_COURSE`, nullable: `null` = «не задано» для существующих курсов). Миграция БД — новый changeSet в changelog `src/main/resources/io/uitrainer/platform/`.
- Форма создания курса: поле обязательное (радиокнопки Да/Нет без предвыбора); форма редактирования — требует выбора, если значение `null`.
- API курса для студии (ответ `/api/platform/link` и список курсов в `tools/studio/platform.ts`) возвращает `containsSensitiveData`.
- `service/LessonJsonValidator.java`: принять `meta.importSource` (объект, `kind == "video"`, числовые поля ≥ 0, `frameTimestampsMs.length ≤ screens.length`) и `meta.containsSensitiveData` (boolean). Тест — `LessonJsonValidatorTest.java`.

### 3.3. Студия

- Локальные курсы/черновики студии хранят `containsSensitiveData` курса; при создании урока `meta.containsSensitiveData` = значение курса (если курс неизвестен — студия спрашивает явно).
- Флажок в карточке урока `studio/src/StudioApp.tsx` сохраняется через `PUT /api/lessons/:id`.

---

## 4. Пайплайн v1 (`tools/studio`)

### 4.1. Модули

- `tools/studio/ffmpeg.ts` — поиск бинарников, `probe(file)` (`ffprobe -print_format json -show_streams -show_format`), запуск с таймаутом и `AbortSignal`, без shell (`spawn` с массивом аргументов).
- `tools/studio/videoFrames.ts` — построение filtergraph (trim → crop → masks), плато-детекция, извлечение PNG.
- `tools/studio/videoLesson.ts` — сессии, лимиты, очистка, вызов `createScreenshotLesson()` из `screenshotLesson.ts` (функция выносится в переиспользуемый экспорт, принимающий буферы PNG и опции `importSource`).

### 4.2. Хранение

```
<studioData>/video-sessions/<sessionId>/
  source.<ext>        # загруженное видео (вне lessons/)
  probe.json
  analysis/           # кадры низкого разрешения для детекции
  frames/<ms>.png     # обработанные кадры-кандидаты
```

Путь строится через `studioPaths.ts` и `safePath.ts`. Сессия удаляется после создания урока, по `DELETE`, по простою 2 ч и при старте студии (очистка «осиротевших» каталогов).

### 4.3. Плато-детекция

1. ffmpeg выдаёт поток кадров отрезка с `fps=5`, `scale=320:-1`, `format=gray` в rawvideo (stdout), после crop и масок.
2. Для соседних кадров считается доля изменившихся пикселей (порог яркости 12/255, `diffRatio`).
3. Плато — серия кадров с `diffRatio < 0,4 %` длительностью ≥ `minStableMs` (по умолчанию 700 мс; ползунок чувствительности 300–2000 мс).
4. Кандидат — середина плато; соседние плато, отличающиеся < 1 %, объединяются (дедупликация); плато короче порога (всплывашки, анимации) отбрасываются.
5. Финальные кадры извлекаются в полном разрешении: `ffmpeg -ss <t> -i source -frames:v 1` с тем же crop/mask filtergraph → PNG.

Ориентир производительности: 3 мин 720p ≈ 2 с, 15 мин ≈ 10–15 с на обычном ноутбуке. Прогресс — по SSE.

### 4.4. API (`tools/studio/server.ts`)

| Метод и путь | Назначение |
| --- | --- |
| `POST /api/video-sessions` | Потоковая загрузка видео (до 2 ГБ), `ffprobe`; ответ `{ sessionId, durationMs, width, height, fps, hasAudio, codec }` |
| `GET /api/video-sessions/:id/frame?t=<ms>&processed=0\|1` | Кадр для предпросмотра (JPEG), с crop/масками или без |
| `POST /api/video-sessions/:id/analyze` | Тело `VideoSliceSettings`; запуск детекции |
| `GET /api/video-sessions/:id/events` | SSE: `progress`, `done { frames: { tMs, url }[] }`, `error` |
| `POST /api/video-sessions/:id/lesson` | Тело `{ title, courseId?, containsSensitiveData, frames: number[] }` (итоговый порядок таймкодов); создаёт урок |
| `DELETE /api/video-sessions/:id` | Отмена, удаление временных файлов |

```ts
interface VideoSliceSettings {
  range: { startMs: number; endMs: number };
  crop?: Rect;
  masks?: (Rect & { style: 'fill' | 'blur' })[];
  minStableMs?: number;
}
```

Все маршруты — под существующей локальной аутентификацией (`localAuth.ts`) и проверкой версии API (`apiVersion.ts`), id сессии — UUID с проверкой формата.

### 4.5. Ограничения

- До 2 ГБ, до 2 ч, разрешение до 3840×2160; итог — до 100 кадров (лимит урока из скриншотов), до 200 МБ.
- Допустимые контейнеры по `ffprobe format_name`: matroska/webm, mov/mp4; имя файла не используется для определения формата.
- Одна активная детекция на сессию, не более 2 сессий одновременно.

---

## 5. Интерфейс студии (`studio/src`)

- `StudioApp.tsx`: пункт «Из видео» в «Новый урок» (неактивен с подсказкой, если ffmpeg не найден).
- `NewVideoLesson.tsx` — мастер из шагов: (1) файл, (2) один отрезок на шкале + поля времени (мульти-отрезков нет; склейка и разрезка уроков — [docs/lesson-split-merge-requirements.md](lesson-split-merge-requirements.md)), (3) обрезка и маски на кадре-предпросмотре (переиспользовать логику прямоугольников из `ScreenshotZoneCanvas.tsx`), (4) нарезка с прогрессом, (5) ревизия.
- `VideoFrameReview.tsx` — лента на базе `ScreenshotFilmstrip.tsx`: удалить, ±1 с/±2 с (запрос нового кадра), «добавить кадр в текущей позиции шкалы», drag-and-drop порядка.
- Флажок «Содержатся конфиденциальные данные» в мастере и в карточке урока; предзаполнение из курса.
- После создания — переход в `StepEditor.tsx` как для урока из скриншотов.

---

## 6. Сквозная модель конфиденциальности

```ts
// shared/sensitivity.ts
export function effectiveSensitive(lesson: { meta: { containsSensitiveData?: boolean } }, course?: { containsSensitiveData?: boolean | null }): boolean {
  return lesson.meta.containsSensitiveData ?? course?.containsSensitiveData ?? true; // неизвестно → считаем конфиденциальным
}
export function canUseExternalAi(sensitive: boolean, gateway: { kind: 'cloud' | 'corporate'; allowedForSensitive: boolean }): boolean {
  return !sensitive || (gateway.kind === 'corporate' && gateway.allowedForSensitive);
}
```

- Предупреждение `ConfirmDialog` перед `/api/export` (`.lesson.zip`, `trainer.html`) и `publishLesson()` показывается, если `effectiveSensitive` = true (дополняет существующее напоминание уроков из скриншотов).
- Обезличиватель (`anonymizer-technical-requirements.md`) использует тот же признак для выбора режима по умолчанию.
- Проверка `canUseExternalAi` выполняется **на сервере студии** перед любым будущим внешним вызовом, а не только в UI.

---

## 7. Безопасность

- Ни видео, ни кадры не передаются по сети в v1 (проверяется тестом с заглушкой `fetch`/сокетов).
- `ffmpeg` вызывается без shell, все аргументы — числа или пути внутри каталога сессии; пользовательское имя файла не попадает в аргументы.
- Path traversal: только `safePath.ts`; id сессии — UUID.
- Таймауты процессов, убийство дочерних процессов при отмене и закрытии студии.
- Видео вне `lessons/`, поэтому не может попасть в `lessonPackage.ts`/`packHtml.ts`; тест проверяет отсутствие видеофайлов и `fileName` в экспорте.
- Логи (`log.ts`) не содержат имени файла и путей пользователя.

---

## 8. Архитектурный задел v2 (не реализуется в v1)

```ts
// shared/aiAssist.ts
export interface AiAssistProvider {
  id: string;
  kind: 'cloud' | 'corporate';
  suggestSteps(input: { frames: { png: Uint8Array; tMs: number }[]; transcript?: TranscriptSegment[]; locale: 'ru' }): Promise<StepSuggestion[]>;
  transcribe?(audio: Uint8Array, opts: { vad: boolean }): Promise<TranscriptSegment[]>;
}
export interface OpenAiCompatibleConfig { baseUrl: string; apiKey: string; model: string; kind: 'cloud' | 'corporate'; allowedForSensitive: boolean }
export interface StepSuggestion { screenIndex: number; action: 'click' | 'input' | 'select'; box: Rect; value?: string; instruction: string; hint?: string; confidence: number }
```

- Вход провайдера — только уже обработанные (обрезанные/замазанные) кадры, не видео.
- Голос: извлечение дорожки `ffmpeg -vn`, VAD, STT (локальный Whisper уже есть в `tools/studio/transcribe.ts` — может быть локальным провайдером); привязка фраз по `importSource.frameTimestampsMs`.
- Ключ API хранится в настройках студии вне урока и не логируется.
- Точка встраивания — после ревизии кадров, до создания урока, либо из редактора по кнопке «Предложить разметку».

---

## 9. Тестирование

### 9.1. Vitest (CI `node`)

- `tools/studio/videoFrames.test.ts` — плато-детекция на синтетических последовательностях (переходы, всплывашка 300 мс, анимация, дубли).
- `tools/studio/videoLesson.test.ts` — генерация тестового ролика `ffmpeg -f lavfi testsrc/color` (≈ 10 с, 2–3 смены экрана), probe, лимиты, crop/маски (пиксели под маской однородны), создание урока с `sourceKind = 'screenshots'` и `importSource`, очистка временных файлов. Пропуск с пометкой при отсутствии ffmpeg.
- `server.security.test.ts` — неверный UUID, traversal, недопустимый контейнер, превышение размера.
- `shared/lesson.test.ts` — `importSource`, `containsSensitiveData`, вырезание `fileName`/`masks` при упаковке.
- `shared/sensitivity.test.ts` — матрица `effectiveSensitive` и `canUseExternalAi`.

### 9.2. Платформа

- `LessonJsonValidatorTest.java` — новые поля; тест сущности/формы курса на обязательность `containsSensitiveData`.

### 9.3. Playwright E2E (`*.e2e.test.ts`, локально)

- `tools/studio/videoLesson.e2e.test.ts`: загрузка тестового ролика → отрезок → crop и маска → нарезка → удаление/сдвиг/добавление кадра → урок в редакторе → экспорт с предупреждением → проверка отсутствия видео в `.lesson.zip`.

---

## 10. Этапы реализации и оценка

| Этап | Содержание | Основные файлы | Оценка (часы агента) |
| --- | --- | --- | --- |
| **Фаза 1. Схема и конфиденциальность** | `importSource`, `containsSensitiveData`, JSON Schema, упаковка, `sensitivity.ts` | `lesson-schema/src/*`, `shared/lessonPackage.ts`, `shared/sensitivity.ts` | 2–3 |
| **Фаза 2. Платформа** | Поле курса, миграция, обязательность в форме, API, валидатор | `Course.java`, `LessonJsonValidator.java`, `tools/studio/platform.ts` | 2–3 |
| **Фаза 3. ffmpeg и сессии** | Поиск/настройка ffmpeg, загрузка, probe, лимиты, очистка, API | `ffmpeg.ts`, `videoLesson.ts`, `server.ts` | 3–4 |
| **Фаза 4. Детекция и извлечение кадров** | Filtergraph crop/masks, плато-детекция, PNG, SSE | `videoFrames.ts` | 3–4 |
| **Фаза 5. UI мастера и ревизии** | Мастер, шкала, crop/маски, лента ревизии, флажок урока, предупреждения | `NewVideoLesson.tsx`, `VideoFrameReview.tsx`, `StudioApp.tsx` | 4–6 |
| **Фаза 6. Тесты и desktop** | Vitest, Playwright, бандл ffmpeg в desktop-сборке | `*.test.ts`, `videoLesson.e2e.test.ts`, `desktop/` | 3–4 |
| **Итого v1** | | | **17–24 ч** |
| *v2 (справочно)* | Провайдеры ИИ, OpenAI-совместимый шлюз, VAD+STT, подсказки разметки | `shared/aiAssist.ts` | *10–14 ч* |

---

## 11. Риски

| Риск | Вероятность | Влияние | Меры |
| --- | --- | --- | --- |
| Нет ffmpeg у автора | Высокая | Высокое | Бандл в desktop, понятная инструкция, настройка пути |
| Маска не закрывает ПДн, сместившиеся при прокрутке | Средняя | Высокое | Предпросмотр всех кадров в ревизии, предупреждение при экспорте, обезличиватель |
| Слишком много/мало кадров | Средняя | Среднее | Ползунок чувствительности, ручная ревизия |
| Большие файлы и долгие операции | Средняя | Среднее | Потоковая загрузка, анализ в низком разрешении, отмена |
| Утечка имени файла/масок в опубликованный урок | Низкая | Среднее | Вырезание полей при упаковке + тест |
