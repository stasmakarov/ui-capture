# Технические требования: сборка урока из серии скриншотов

| Параметр | Значение |
| --- | --- |
| **Проект** | UI Trainer / ui-capture |
| **Дата** | 19 декабря 2026 |
| **Статус** | Черновик, решения по открытым вопросам приняты 19.12.2026 |
| **Бизнес-требования** | [docs/lesson-from-screenshots-business-requirements.md](lesson-from-screenshots-business-requirements.md) |
| **Связанные документы** | [docs/anonymizer-business-requirements.md](anonymizer-business-requirements.md), [docs/anonymizer-technical-requirements.md](anonymizer-technical-requirements.md) |

---

## 1. Назначение и трассировка требований

Документ описывает техническую реализацию создания, редактирования, прохождения, упаковки и публикации уроков-тренажёров, собранных из серии статических изображений (скриншотов) без живой записи браузера. Код в рамках данного этапа не изменяется; документ служит основой для постановки задач и реализации.

Все пункты бизнес-требований покрываются архитектурой ниже:

| Бизнес-требование | Техническая реализация |
| --- | --- |
| Создание урока «Из скриншотов», загрузка серии PNG/JPG | Мастер в студии + `POST /api/lessons/from-screenshots` (`tools/studio/screenshotLesson.ts`) |
| Переупорядочивание, добавление, удаление скриншотов | `PUT /api/lessons/:id`, `POST /api/lessons/:id/screens`, `DELETE /api/lessons/:id/screens/:screenId` |
| Замена картинки шага с сохранением настроек | `PUT /api/lessons/:id/screens/:screenId/image` с пропорциональным пересчётом `hotspot.box` |
| Ручное рисование активной зоны | Интерактивный холст `ScreenshotZoneCanvas` поверх `.screen-preview` в `StepEditor.tsx` |
| Действия: клик, ввод текста, выбор из списка с ручными вариантами | `LessonStep.action` (`click` / `input` / `select`) + новое поле `Hotspot.options` |
| Подсказка, ошибка, озвучка, порог 85% (настраивается), кнопка «Пройден» | Переиспользование существующих полей `LessonStep`, `LessonMeta` и механизма завершения урока на платформе |
| Только режим «Скриншот» в плеере, без HTML | `meta.sourceKind = 'screenshots'`, `screen.html = ""`, скрытие вкладки «Разметка» в `player/src/App.tsx` |
| Раскрытый список отдельным скриншотом | Следующий шаг-скриншот с зоной и действием `click` (подсказка в редакторе) |
| Обезличивание только ручных значений + напоминание перед отправкой | Фильтр источника в обезличивателе + `ConfirmDialog` перед публикацией и экспортом |
| Публикация в составе курса на платформу | Штатный `publishLesson()` (`tools/studio/platform.ts`) после правок `lessonPackage.ts` и `packHtml.ts` |

---

## 2. Принятые решения (подтверждены 19.12.2026)

По пяти открытым вопросам из раздела 8 бизнес-требований автор принял решения:

1. **Смешивание скриншотов и записанных экранов — не поддерживается** (подтверждено). Урок целиком имеет один источник: `recording` либо `screenshots`. Пустой `screen.html` в схеме не мешает добавить гибридные уроки в будущем.
2. **Форматы и лимиты — подтверждено:** PNG и JPEG (проверка по magic bytes); до **15 МБ** на файл, до **100** экранов, до **200 МБ** на урок. Без принудительного пересжатия; при стороне > 3840 px — предупреждение с предложением уменьшить до 1920 px на клиенте.
3. **Массовый импорт — включён в v1 (изменено):** кроме выбора нескольких файлов и drag-and-drop файлов поддерживаются **импорт папки** (`webkitdirectory` и перетаскивание папки) и **импорт архива ZIP/RAR** (RAR4 и RAR5). Порядок — натуральная сортировка по относительному пути; не-изображения, скрытые файлы и `__MACOSX/` пропускаются с отчётом автору (см. §4.4). Если в корне папки или архива есть необязательный index.txt, порядок берётся из него; картинки вне списка добавляются в конец и отмечаются в отчёте.
4. **Наложение набираемого текста в зоне ввода — предварительно принято, проверить по факту** на прототипе/реализации (`ScreenshotField` в `player/src/Stage.tsx`).
5. **Предупреждение о реальных данных при экспорте — да** (подтверждено): то же напоминание перед `.lesson.zip` и `trainer.html`, что и перед публикацией.

---

## 3. Изменения в модели данных и схеме урока (`lesson-schema`)

Версия схемы `LESSON_SCHEMA_VERSION = 1` сохраняется: все добавления опциональны и обратно совместимы с существующими уроками.

### 3.1. Изменения в `lesson-schema/src/lesson.ts`

1. **Тип источника урока в `LessonMeta`:**
   - Добавить тип `export type LessonSourceKind = 'recording' | 'screenshots';`.
   - В `LessonMeta` добавить опциональное поле `sourceKind?: LessonSourceKind;`. Для ранее созданных уроков отсутствие поля трактуется как `'recording'`.
   - Для урока из скриншотов всегда устанавливаются:
     - `meta.sourceKind = 'screenshots'`;
     - `meta.defaultRenderMode = 'screenshot'`;
     - `meta.generator = 'studio-screenshots'`;
     - `meta.autoStepRatio = 0` (все шаги размечены вручную);
     - `meta.fidelity = []`;
     - `sourceSite = ''`.
2. **Экран без HTML (`LessonScreen`):**
   - Поле `screen.html` остаётся строкой и для скриншотных экранов имеет значение `""` (пустая строка).
   - Проверка реального кода показала, что и `readString(screen, 'html')` в `lesson-schema/src/lesson.ts`, и `readString(screen, "html")` в `LessonJsonValidator.java` принимают пустую строку `""`, а `LessonPackageReader.java` (`addIfPath`) уже пропускает пустые строки.
   - Поле `screen.url` — `""`, `screen.screenshot` — относительный путь вида `original/s1.png` или `original/s1.jpg`.
   - Поле `screen.viewport` хранит реальные пиксельные размеры изображения `{ width, height }`. Поле `lesson.viewport` заполняется размерами первого скриншота (или `{ width: 1280, height: 800 }` при пустом списке).
3. **Варианты списка в `Hotspot`:**
   - Добавить опциональное поле `options?: SelectOption[];` (где `SelectOption = { value: string; text: string }` — тип уже существует в `lesson-schema/src/lesson.ts`).
   - Для `hotspot.kind === 'select'` в уроке без HTML варианты списка хранятся прямо в `hotspot.options`.
   - Поле `hotspot.selector` для ручной зоны заполняется пустой строкой `""`, `hotspot.id` — `hs-<screenId>-1`.
4. **Строгий разбор в `parseLesson()`:**
   - В `readHotspot()` валидировать опциональное поле `options`: если присутствует, это массив объектов `{ value: string, text: string }`.
   - В `parseLesson()` валидировать `meta.sourceKind`: если присутствует, допустимы только `'recording' | 'screenshots'`.
5. **Порог прохождения и завершение урока:**
   - Порог `DEFAULT_AUTO_RENDER_MATCH_THRESHOLD = 85` и настраиваемые параметры урока наследуются без изменений; ручная кнопка «Пройден» и учёт прогресса на платформе (`LessonProgressService.java`, `StudentCourseView.java`) работают по общему контракту урока независимо от `sourceKind`.

### 3.2. Изменения в JSON Schema (`lesson-schema/src/schema.ts` и `lesson.schema.json`)

В `lesson-schema/src/schema.ts` все объекты имеют `additionalProperties: false`. Необходимо:

- В описание `hotspot` добавить свойство:
  - `options`: массив объектов `{ type: 'object', additionalProperties: false, required: ['value', 'text'], properties: { value: { type: 'string' }, text: { type: 'string' } } }`.
- В описание `meta` добавить свойство:
  - `sourceKind`: `{ type: 'string', enum: ['recording', 'screenshots'] }`.
- Перегенерировать `lesson-schema/schema/lesson.schema.json` командой `npm run schema`.

---

## 4. Хранение файлов и API в студии (`tools/studio`)

### 4.1. Структура файлов на диске

Урок из скриншотов хранится в том же каталоге `<lessonsDir>/<id>/`, что и записанный урок:

```text
<lessonsDir>/<id>/
├── lesson.json
├── original/
│   ├── s1.png
│   ├── s2.jpg
│   └── ...
└── audio/               # опционально, при добавлении озвучки шагов
    └── step-1.wav
```

Каталог `screens/` не создаётся (HTML-снимков нет). `STATIC_TYPES` в `tools/studio/server.ts` уже отдаёт `.png`, `.jpg`, `.jpeg` по маршруту `GET /lessons/<id>/original/...`.

### 4.2. Новый модуль `tools/studio/screenshotLesson.ts`

Вынести бизнес-логику работы со скриншотными уроками в отдельный модуль (для удобного unit-тестирования без поднятия HTTP-сервера):

- **Валидация изображений (`inspectImageBytes`):**
  - Проверка magic bytes: PNG (`89 50 4E 47 0D 0A 1A 0A`) или JPEG (`FF D8 FF`). Отклонять файлы с подменённым расширением, SVG, WebP и повреждённые буферы с HTTP 400.
  - Извлечение размеров `{ width, height }` напрямую из заголовков: PNG — чанк `IHDR` (байты 16–23, big-endian uint32); JPEG — сканирование маркеров `SOF0/SOF1/SOF2` (`FF C0/C1/C2`). Это не требует добавления тяжёлых нативных зависимостей вроде `sharp`.
  - Проверка лимитов: файл ≤ 15 МБ, разрешение > 0×0 и ≤ 16384×16384, суммарный размер урока ≤ 200 МБ, экранов ≤ 100.
- **Генерация `id` урока:** переиспользование существующего генератора slug (`^[a-z0-9-]{2,48}$`) с защитой от коллизий в `lessonsDir`.
- **Пропорциональный пересчёт зоны при замене картинки (`rescaleBox`):**
  - Если новый скриншот имеет другие размеры `(newW, newH)` вместо `(oldW, oldH)`, координаты `hotspot.box` масштабируются пропорционально (`x * newW / oldW`, `y * newH / oldH`, `width * newW / oldW`, `height * newH / oldH`) с округлением и ограничением внутри `[0, newW] × [0, newH]`.
  - При замене картинки имя файла получает суффикс версии (например, `original/s2-r2.png`), старый файл удаляется после атомарной записи `lesson.json`. Это исключает показ кэшированной браузером старой картинки.
- **Поддержка связности `nextScreenId`:** при создании, вставке, переупорядочивании и удалении шагов цепочка `step[i].nextScreenId = step[i + 1]?.screenId ?? null` автоматически пересчитывается.

### 4.3. Новые маршруты в `tools/studio/server.ts`

Все маршруты защищены существующей проверкой токена (`localAuth.ts`), валидацией путей (`safePath.ts`) и блокировкой урока (`withLessonLock` из `tools/studio/lessonLock.ts`).

| Метод и путь | Назначение | Тело запроса | Ответ |
| --- | --- | --- | --- |
| `POST /api/lessons/from-screenshots` | Создать новый урок из серии скриншотов | `multipart/form-data`: `title`, `description` (опц.), `files[]` (в нужном порядке) | `201` JSON созданного `Lesson` |
| `POST /api/lessons/:id/screens` | Добавить 1+ скриншотов в существующий урок | `multipart/form-data`: `insertIndex` (опц., по умолчанию в конец), `files[]` | `200` обновлённый `Lesson` |
| `PUT /api/lessons/:id/screens/:screenId/image` | Заменить картинку шага, сохранив все настройки | `multipart/form-data`: `file` (1 файл) | `200` обновлённый `Lesson` |
| `DELETE /api/lessons/:id/screens/:screenId` | Удалить экран, связанные шаги и файл картинки | — | `200` обновлённый `Lesson` |

- Переупорядочивание шагов и редактирование зон/действий/текстов идут через существующий `PUT /api/lessons/:id` (с пересчётом `nextScreenId` и атомарной записью `writeLessonAtomic`).
- Для разбора `multipart/form-data` использовать встроенный в Node 22 Web API `new Response(buffer, { headers: { 'content-type': contentType } }).formData()` поверх потокового чтения с лимитом размера (аналогично `readRaw(request, limit)`), что позволяет обойтись без внешних npm-пакетов.
- После любой мутации вызывается `writeCatalog(lessonsDir)` для обновления `lessons/index.json`.
- В `lessonList()` (`tools/studio/server.ts`) добавить поле `sourceKind: lesson.meta.sourceKind ?? 'recording'`, чтобы каталог студии мог показывать бейдж типа урока и запускать напоминание перед публикацией.

---

### 4.4. Импорт папки и архива ZIP/RAR

- **Папка** разбирается на клиенте: браузер отдаёт файлы с `webkitRelativePath` (или через `DataTransferItem.webkitGetAsEntry()` при перетаскивании папки, с рекурсивным обходом). Клиент отбрасывает скрытые файлы и `__MACOSX`, сортирует по пути и отправляет файлы обычным multipart в `POST /api/lessons/from-screenshots` / `POST /api/lessons/:id/screens`, передавая поле `paths[]` с относительными путями (только для сортировки и отчёта, на диск они не попадают). Сервер повторно применяет все проверки.
- **Архив ZIP или RAR** загружается как поле `archive` (одно на запрос) в те же два маршрута. Тип определяется по magic bytes: ZIP (`50 4B 03 04` / `50 4B 05 06` / `50 4B 07 08`), RAR4 (`52 61 72 21 1A 07 00`) и RAR5 (`52 61 72 21 1A 07 01 00`). ZIP распаковывается в памяти в `tools/studio/screenshotLesson.ts` (`readScreenshotArchive`) на базе `tools/package/zipStore.ts`, расширенного поддержкой deflate (`node:zlib` `inflateRawSync` с `maxOutputLength`). RAR4/RAR5 распаковываются через `node-unrar-js` (WASM, без системного `unrar`) в `shared/rarExtract.ts`. Для RAR обратные слэши в именах нормализуются в `/`, затем применяются те же проверки пути.
- **Защита (zip-bomb / rar-bomb, path traversal, мусор):**
  - сжатый архив ≤ 200 МБ (лимит `readRaw` для маршрута);
  - не более **500** записей в архиве и не более **100** принятых изображений;
  - каждая запись после распаковки ≤ 15 МБ, сумма ≤ 200 МБ; лимит проверяется по фактически распакованным байтам, а не по заголовку; коэффициент сжатия записи > 100:1 — отказ;
  - имена записей используются только для сортировки; файлы сохраняются под сгенерированными именами `original/sN.png|jpg`, так что `../`, абсолютные пути и обратные слэши не выводят за каталог урока; такие записи дополнительно отклоняются;
  - симлинки, каталоги, зашифрованные записи и вложенные архивы пропускаются;
  - пропускаются `__MACOSX/`, файлы и каталоги с точкой в начале, `Thumbs.db`, `desktop.ini`;
  - каждая оставшаяся запись проверяется `inspectImageBytes` (magic bytes PNG/JPEG, размеры); остальные пропускаются;
  - если после фильтра нет ни одного изображения — HTTP 400 «В архиве нет PNG/JPG».
- **Сортировка:** натуральная по относительному пути (`Intl.Collator('ru', { numeric: true, sensitivity: 'base' })`), одна функция `naturalComparePaths` в `shared/` для клиента и сервера.
- **Ответ** дополняется отчётом `{ lesson, imported, skipped: [{ path, reason }] }`; UI показывает пропущенные файлы.
- Файл порядка index.txt (необязательный): если в корне выбранной папки или архива ZIP/RAR есть index.txt (UTF-8, BOM допускается, переводы строк LF/CRLF), порядок берётся из него: одна строка — имя файла или относительный путь, пробелы по краям обрезаются, пустые строки и строки с # в начале игнорируются, повторы учитываются по первому вхождению. При импорте папки клиент передаёт index.txt отдельным полем index в том же multipart-запросе, что и картинки; в ZIP/RAR он читается сервером из корня архива. Если index.txt нет — натуральная сортировка. Картинки, не перечисленные в index.txt, добавляются в конец в натуральном порядке и отмечаются в отчёте (unlisted); строки index.txt без подходящей картинки дают предупреждение (missing). Сам index.txt не считается картинкой и не попадает в список пропущенных файлов. Порядок строит одна функция orderByIndexFile в shared/ для клиента и сервера.

---

## 5. Интерфейс студии (`studio/src`)

### 5.1. Создание урока («Новый урок» в `StudioApp.tsx`)

В экране `NewLesson` (`studio/src/StudioApp.tsx`) добавить переключатель способа создания:

- **«Записать в браузере»** — существующая форма без изменений.
- **«Собрать из скриншотов»** — новый компонент `studio/src/NewScreenshotLesson.tsx`:
  - Поля: «Название урока» (обязательно), «Описание» (опционально).
  - Зона загрузки: кнопка «Выбрать скриншоты» (`multiple`, `accept="image/png,image/jpeg"`) + drag-and-drop файлов.
  - Предпросмотр ленты загружаемых файлов с натуральной сортировкой по имени, возможностью перетаскивать миниатюры для изменения порядка, добавлять ещё файлы и удалять лишние до создания.
  - Предупреждение, если файл > 15 МБ, неподдерживаемого формата или > 3840 px по стороне (с кнопкой уменьшения до 1920 px на клиенте).
  - Кнопка **«Выбрать папку»** (`<input type="file" webkitdirectory>`) и перетаскивание папки; кнопка **«Загрузить архив (ZIP/RAR)»** (`accept=".zip,.rar,application/zip,application/vnd.rar,application/x-rar-compressed"`), также drag-and-drop `.zip` и `.rar`. После импорта студия показывает отчёт (сколько принято, что пропущено и почему), порядок можно поправить в ленте. Отчёт включает предупреждения по index.txt: картинки, не перечисленные в нём (добавлены в конец), и строки, для которых картинка не найдена.
  - Кнопка «Создать урок» отправляет `POST /api/lessons/from-screenshots` и сразу открывает `StepEditor`.

### 5.2. Редактор шагов и активных зон (`StepEditor.tsx` + `ScreenshotZoneCanvas.tsx`)

В `studio/src/StepEditor.tsx` уже есть лента шагов `ol.step-list` с миниатюрами, drag-and-drop переупорядочиванием и кнопками «Вверх/Вниз», а также блок `.screen-preview` с отображением `.hotspot-mark`.

Для уроков с `lesson.meta.sourceKind === 'screenshots'` в `StepEditor.tsx` добавляются:

1. **Управление лентой скриншотов:**
   - Кнопка **«+ Добавить скриншоты»** в шапке ленты (вставка после текущего шага или в конец; вызывает `POST /api/lessons/:id/screens`).
   - В панели деталей шага — кнопка **«Заменить картинку»** (выбирает PNG/JPG, вызывает `PUT /api/lessons/:id/screens/:screenId/image`; настройки шага, действие, зона, подсказка, ошибка и аудио сохраняются).
   - Удаление шага через существующий `ConfirmDialog` для скриншотных уроков вызывает `DELETE /api/lessons/:id/screens/:screenId`, очищая неиспользуемый файл изображения.
2. **Интерактивный редактор активной зоны (`studio/src/ScreenshotZoneCanvas.tsx`):**
   - Заменяет статичный `<span className="hotspot-mark">` внутри `.screen-preview` для уроков из скриншотов.
   - Работает на Pointer Events (`onPointerDown` / `onPointerMove` / `onPointerUp` с `setPointerCapture`):
     - Рисование нового прямоугольника перетаскиванием по свободной области изображения.
     - Перемещение существующего прямоугольника за его тело.
     - Изменение размера за 8 маркеров по углам и сторонам.
   - Пересчёт координат между отображаемым размером `<img>` (`getBoundingClientRect()`) и реальными пикселями `screen.viewport`: `x = Math.round((clientX - rect.left) * (viewport.width / rect.width))`.
   - Минимальный размер зоны — `12 × 12` px; координаты всегда ограничиваются границами изображения.
   - Отображение компактной подписи координат `x, y, w × h` и кнопка «Сбросить зону».
3. **Настройка действия шага:**
   - Переключатель типа действия:
     - **Клик** → `step.action = 'click'`, `step.confirm = null`, `step.expectedValue = ''`, `hotspot.kind = 'clickable'`.
     - **Ввод текста** → `step.action = 'input'`, `step.confirm = 'match'`, `hotspot.kind = 'input'`, поле «Ожидаемое значение» (`expectedValue`), автогенерация инструкции по умолчанию через `syncInstructionIfDefault()`.
     - **Выбор из списка** → `step.action = 'select'`, `step.confirm = null`, `hotspot.kind = 'select'`.
   - **Редактор вариантов списка (для `action === 'select'`):**
     - Список строк `hotspot.options`: добавление нового варианта, редактирование текста (`value` по умолчанию равен `text`), удаление, изменение порядка.
     - Радиокнопка «Правильный вариант» — записывает выбранный элемент в `step.expectedValue` и `step.expectedText`.
     - Информационная подсказка в интерфейсе: *«Если нужно показать раскрытый список на экране, добавьте скриншот с открытым меню следующим шагом и поставьте на нужный пункт зону с действием „Клик“»*.
4. **Озвучка, тексты и валидация:**
   - Поля «Инструкция», «Подсказка», «Сообщение об ошибке», «Распознанный текст» и блок аудио/транскрибации (плюс кнопка записи/загрузки аудио на шаг через существующий `POST /api/lessons/:id/steps/:stepId/audio`) работают идентично записанным урокам.
   - Валидация перед сохранением и публикацией: подсветка шагов без нарисованной зоны (`box.width < 12 || box.height < 12`), с пустым `expectedValue` у `input`/`select` или с числом вариантов < 2 у `select`.

### 5.3. Напоминание перед публикацией и экспортом

В `studio/src/StudioApp.tsx` (рядом с существующим `publishConfirm`) для уроков с `sourceKind === 'screenshots'`:

- При нажатии «Опубликовать на сервер» (а также при экспорте `.lesson.zip` / `trainer.html` согласно решению №5) открывается `ConfirmDialog`:
  - Заголовок: **«Проверьте скриншоты перед отправкой»**.
  - Текст: **«Проверьте, что на скриншотах нет реальных данных. Студия не распознаёт и не скрывает текст на самих изображениях.»**
  - Кнопки: **«Вернуться к редактированию»** (переводит в `StepEditor`) и **«Отправить урок»** / **«Экспортировать»**.
- Если в уроке также есть необработанные ручные значения в обезличивателе (см. раздел 8), диалоги объединяются в единый шаг проверки, чтобы не показывать автору два модальных окна подряд.

---

## 6. Изменения в плеере (`player/src`)

### 6.1. `player/src/App.tsx`

1. **Определение скриншотного урока:**
   - Ввести helper `isScreenshotOnlyLesson(lesson: Lesson): boolean`: возвращает `true`, если `lesson.meta.sourceKind === 'screenshots'` либо у всех экранов `!screen.html`.
2. **Блокировка режима «Разметка»:**
   - При открытии урока (`openLesson`) если `isScreenshotOnlyLesson(lesson)`, принудительно устанавливать `renderMode = 'screenshot'`.
   - В компоненте `Player` скрывать переключатель «Разметка / Скриншот» (или оставлять неактивный индикатор «Режим: Скриншот») для таких уроков.
   - На экране завершения (`runtime.status === 'done'`) для скриншотного урока выводить текст *«Все шаги выполнены.»* без фразы *«Можно переключить показ на скриншот и пройти тот же урок ещё раз»*.
3. **Адаптивный `FitFrame` под размер скриншота:**
   - Сейчас `FitFrame` в `player/src/App.tsx` жёстко использует `1280` и `800`.
   - Передать в `FitFrame` проп `viewport: { width: number; height: number }` из текущего `screen.viewport`, вычислять масштаб `scale = Math.min(1, Math.max(0.2, (node.clientWidth - 8) / viewport.width))` и задавать размеры контейнера `width: viewport.width * scale`, `height: viewport.height * scale`. Это гарантирует корректное отображение скриншотов 1920×1080, 1440×900, Retina и нестандартных обрезок.

### 6.2. `player/src/Stage.tsx`

1. **Защита от пустого `screen.html`:**
   - В условии `wantsSelectHtml` добавить проверку `Boolean(screen.html)`, чтобы плеер не делал бессмысленный `fetch('/lessons/<id>/')` при отсутствии HTML-файла.
2. **Опции выпадающего списка без HTML:**
   - В `optionsForSelect(hotspot, pageHtml, step)`: если `hotspot.options && hotspot.options.length > 0`, использовать `hotspot.options` напрямую (без вызова `selectOptionValues(html, hotspot.selector)`). Для записанных уроков без `hotspot.options` сохраняется прежний разбор HTML.
3. **Элементы ввода и выбора поверх зоны:**
   - `ScreenshotField` уже рендерит `<input className="shot-input">` по `boxStyle(field.box)`. Доработать CSS (`player`) так, чтобы поле ввода имело аккуратную полупрозрачную подложку и контрастный текст, имитируя ввод прямо на скриншоте (решение №4, проверить по факту), а `ScreenshotSelect` — читаемый выпадающий список в границах зоны.
   - При `renderMode === 'screenshot'` и пустом `screen.html` режим `dom` недостижим; на всякий случай в `Stage` добавить fallback: если `renderMode === 'dom' && !screen.html`, рендерить ветку `screenshot`.

---

## 7. Упаковка, экспорт и совместимость с платформой

Анализ реального кода выявил два места в Node-инструментах, которые сегодня упадут на уроке без `screens/sN.html`, тогда как Java-бэкенд платформы уже практически готов:

1. **`tools/package/lessonPackage.ts`:**
   - В `referencedPaths(lesson)` сейчас выполняется безусловное `paths.add(screen.html)`. При `screen.html === ""` это вызывает ошибку в `assertPackagePath("")` внутри `buildPackageBytes()`.
   - **Правка:** добавить проверку `if (screen.html) paths.add(screen.html)` (аналогично тому, как уже сделано для `step.audio`).
2. **`tools/pack/packHtml.ts`:**
   - В цикле по `lesson.screens` сейчас безусловно вызывается `readFile(path.join(root, screen.html), 'utf8')` и `inlineScreenHtml()`. При `screen.html === ""` вызов падает с `EISDIR`, а в `buildPublishPackage()` (`tools/studio/platform.ts`) ошибка проглатывается блоком `catch`, из-за чего `trainer.html` не попадает в пакет и на платформе ломается предпросмотр урока.
   - **Правка:** выполнять `inlineScreenHtml` только при `if (screen.html)`; `screenshots[screen.id] = fileDataUri(path.join(root, screen.screenshot))` остаётся без изменений (`inlineAssets.ts` уже знает MIME-типы `.png`, `.jpg`, `.jpeg`).
3. **`tools/studio/platform.ts`:**
   - `buildPublishPackage()` и `publishLesson()` работают без изменений после правок в `lessonPackage.ts` и `packHtml.ts`: в `.lesson.zip` попадут `manifest.json`, `lesson.json`, `original/*`, `audio/*` (если есть) и `trainer.html`.
4. **Платформа (`platform-backend`):**
   - `LessonPackageReader.java` уже пропускает пустой `screen.html` в `addIfPath()`, разрешает каталог `original/` и проверяет `manifest.json` по SHA-256.
   - `LessonImportService.java` сохраняет `lesson.json` в JSONB и файлы в `FileStorage`, допускает пустой `sourceSite` (`sourceSite.isEmpty() ? null : sourceSite`).
   - `LessonJsonValidator.java` уже пропускает `html: ""` через `readString()`. Рекомендуется добавить опциональную проверку `meta.sourceKind` и `hotspot.options` (если поля присутствуют) для паритета с `parseLesson()` в TypeScript.
   - Ограничение размера загрузки `ImportUploadLimit.java` (300 МБ по умолчанию) с запасом покрывает лимит урока в студии (200 МБ).

---

## 8. Интеграция с обезличиванием

Модуль обезличивания проектируется отдельно: [docs/anonymizer-business-requirements.md](anonymizer-business-requirements.md) и [docs/anonymizer-technical-requirements.md](anonymizer-technical-requirements.md). Интеграция для уроков с `sourceKind === 'screenshots'` строится по следующим правилам:

- **Источники данных для таблицы обезличивания:** экстрактор обезличивателя читает **только вручную введённые структурированные поля** урока:
  - `step.expectedValue` и `step.expectedText` (для действий `input` и `select`);
  - `hotspot.options[].text` и `hotspot.options[].value` (для действий `select`).
- **Словарь курса:** применяется к этим значениям по тем же правилам, что и для записанных уроков.
- **Изображения в `original/`:** не анализируются и не изменяются (OCR и нейросетевое распознавание не используются).
- **Статус обезличивания и напоминание:** даже если ручных значений в уроке нет (например, все шаги — «Клик») или таблица обезличена, перед отправкой на платформу (и экспортом) для `sourceKind === 'screenshots'` всегда показывается напоминание проверить сами скриншоты на отсутствие реальных данных.

---

## 9. План тестирования

В CI-конвейере (`.github/workflows/ci-linux.yml`) джоба `node` запускает Vitest с исключениями `--exclude '**/*.e2e.test.ts'`. Поэтому тесты разделяются на три слоя:

### 9.1. Unit- и интеграционные тесты (выполняются в CI `node`)

- **`shared/lesson.test.ts` (и тесты `lesson-schema`):**
  - Разбор урока с `meta.sourceKind: 'screenshots'`, `screen.html: ""`, `hotspot.options`.
  - Валидация по `lesson-schema/schema/lesson.schema.json` (проверка `additionalProperties: false`, отклонение невалидных `sourceKind` и `options`).
- **`tools/package/lessonPackage.test.ts`:**
  - `buildPackageBytes()` и `openPackage()` для скриншотного урока без `screens/*.html`; проверка, что отсутствие файла из `original/` по-прежнему вызывает ошибку.
- **`tools/pack/packHtml.test.ts`:**
  - `packHtml()` успешно собирает автономный `trainer.html` из урока без `screens/*.html` (включая и PNG, и JPG).
- **`tools/studio/screenshotLesson.test.ts` (новый):**
  - Проверка magic bytes (PNG/JPEG проходят, SVG/текст с расширением `.png` отклоняются).
  - Парсинг размеров PNG (IHDR) и JPEG (SOF0/SOF2).
  - Проверка лимитов (размер файла > 15 МБ, число экранов > 100).
  - Пропорциональный пересчёт `hotspot.box` при замене картинки на другое разрешение.
  - HTTP-тесты эндпоинтов `POST /api/lessons/from-screenshots`, `POST /api/lessons/:id/screens`, `PUT /api/lessons/:id/screens/:screenId/image`, `DELETE /api/lessons/:id/screens/:screenId`, проверка цепочки `nextScreenId`.
- **`tools/studio/server.security.test.ts`:**
  - Новые эндпоинты требуют валидный `X-Studio-Token`, блокируют path traversal в `screenId` и имени загружаемого файла.
- **`player/src/selectPlayback.test.ts`:**
  - `optionsForSelect()` возвращает `hotspot.options` при `html === null` и корректно сверяет `expectedValue` / `expectedText`.

- **`tools/studio/screenshotArchive.test.ts` (новый):**
  - zip с PNG/JPG во вложенных папках импортируется в натуральном порядке (`2.png` раньше `10.png`);
  - пропуск `__MACOSX/`, скрытых файлов, `.txt`, файла `.png` с чужими magic bytes; отчёт `skipped`;
  - отказ: zip/rar-bomb (высокий коэффициент сжатия, сумма > 200 МБ), > 500 записей, запись > 15 МБ, имена с `../` и абсолютным путём, архив без изображений, не-zip/не-rar под видом архива, повреждённый RAR;
  - RAR4 и RAR5: PNG/JPG + index.txt + мусор; зашифрованные записи пропускаются; traversal и лимиты отклоняются;
  - импорт папки: `paths[]` задаёт порядок, имена не попадают на диск;
  - index.txt задаёт порядок (имена и относительные пути, BOM, CRLF, комментарии #, пустые строки, повторы);
  - картинки вне index.txt — в конце в натуральном порядке и в отчёте unlisted; строки без картинки — предупреждение missing; сам index.txt не попадает в skipped;
  - без index.txt — натуральная сортировка; index.txt в подпапке не используется.

### 9.2. Тесты платформы (выполняются в CI `platform-backend`)

- **`StudioApiTest.java` / `LessonPackageReaderTest`:**
  - Импорт `.lesson.zip` скриншотного урока (без `screens/*.html`, с `sourceKind: "screenshots"` и `hotspot.options`) возвращает HTTP 200, создаёт `Lesson` и `LessonVersion`, сохраняет `trainer.html` для предпросмотра.

### 9.3. Браузерные E2E-тесты (`*.e2e.test.ts`, Playwright, локальный прогон)

- **`tools/studio/screenshotLesson.e2e.test.ts` (новый):**
  - Создание урока из 3 скриншотов (PNG + JPG), переупорядочивание перетаскиванием.
  - Рисование активных зон мышью на каждом шаге: шаг 1 — «Клик», шаг 2 — «Ввод текста», шаг 3 — «Выбор из списка» с 3 ручными вариантами.
  - Импорт папки и архива ZIP/RAR с мусорными файлами: в ленте только изображения в натуральном порядке, показан отчёт о пропущенных.
  - Замена картинки шага 2 с проверкой сохранения текста, зоны и настроек.
  - Открытие в плеере: вкладка «Разметка» скрыта, урок проходит все 3 шага в режиме «Скриншот» до завершения.
  - Нажатие «Опубликовать на сервер» показывает диалог напоминания о проверке скриншотов.

---

## 10. Этапы реализации и оценка трудозатрат

| Этап | Содержание | Основные файлы | Оценка (часы агента) |
| --- | --- | --- | --- |
| **Фаза 1. Схема, упаковка и платформа** | `sourceKind`, `hotspot.options`, JSON Schema, правки `lessonPackage.ts` и `packHtml.ts`, валидация и тест в `platform-backend` | `lesson-schema/src/*`, `tools/package/lessonPackage.ts`, `tools/pack/packHtml.ts`, `LessonJsonValidator.java` | 2–3 ч |
| **Фаза 2. Backend API студии** | Модуль `screenshotLesson.ts` (валидация PNG/JPEG, размеры, rescale), 4 эндпоинта в `server.ts`, unit- и security-тесты | `tools/studio/screenshotLesson.ts`, `tools/studio/server.ts`, `*.test.ts` | 3–4 ч |
| **Фаза 2а. Импорт папки и ZIP/RAR** | Безопасная распаковка (лимиты, zip/rar-bomb, path traversal, фильтр не-изображений и `__MACOSX`), натуральная сортировка, отчёт о пропусках, UI «Выбрать папку» / «Загрузить архив (ZIP/RAR)», тесты | `tools/studio/screenshotLesson.ts`, `tools/package/zipStore.ts`, `shared/rarExtract.ts`, `studio/src/NewScreenshotLesson.tsx`, `screenshotArchive.test.ts` | 3–4 ч |
| **Фаза 3. Плеер** | `isScreenshotOnlyLesson`, блокировка «Разметки», адаптивный `FitFrame`, `optionsForSelect` без HTML, стилизация наложения ввода/списка | `player/src/App.tsx`, `player/src/Stage.tsx`, `player/src/selectPlayback.test.ts` | 2–3 ч |
| **Фаза 4. UI студии** | `NewScreenshotLesson.tsx`, `ScreenshotZoneCanvas.tsx`, расширение `StepEditor.tsx` (добавить/заменить/удалить скриншот, выбор действия и списка), диалог напоминания перед публикацией/экспортом | `studio/src/StudioApp.tsx`, `studio/src/StepEditor.tsx`, `studio/src/ScreenshotZoneCanvas.tsx`, `studio/src/NewScreenshotLesson.tsx` | 5–6 ч |
| **Фаза 5. E2E-тесты и интеграция с обезличивателем** | Playwright-сценарий `screenshotLesson.e2e.test.ts`, стыковка с экстрактором и диалогом обезличивателя | `tools/studio/screenshotLesson.e2e.test.ts`, модуль обезличивания | 2–3 ч |
| **Итого** | | | **17–23 ч** |

---

## 11. Риски и меры снижения

| Риск | Вероятность | Влияние | Меры снижения |
| --- | --- | --- | --- |
| Большой вес автономного `trainer.html` (лимит 25 МБ в `singlefile.ts`) и архива `.lesson.zip` из-за несжатых Retina PNG | Средняя | Высокое | Лимит 15 МБ/файл и 200 МБ/урок; предупреждение при > 3840 px с предложением клиентского ресайза до 1920 px; предупреждение в UI, если `trainer.html` превышает 25 МБ |
| Смещение активной зоны при замене скриншота на картинку с другими пропорциями | Средняя | Среднее | Пропорциональный пересчёт `hotspot.box` по `newW/oldW` и `newH/oldH` + визуальное уведомление «Картинка заменена, проверьте положение зоны» |
| Кэширование браузером старой картинки после замены файла с тем же именем | Высокая | Среднее | Версионирование имени файла (`original/s2-r2.png`) с удалением старого файла после сохранения `lesson.json` |
| Рассинхронизация строгой JSON Schema (`additionalProperties: false`) и Java-валидатора | Низкая | Высокое | Единая Фаза 1: одновременное обновление `lesson.ts`, `schema.ts`, `npm run schema`, `LessonJsonValidator.java` и кросс-тесты в обоих CI-джобах |
| Попадание реальных данных на скриншотах на сервер | Средняя | Высокое | Неотключаемое напоминание перед публикацией и экспортом с быстрым возвратом в редактор; явная пометка в UI, что картинки не обезличиваются автоматически |
| Zip-bomb или path traversal в загружаемом архиве | Средняя | Высокое | Лимиты по фактически распакованным байтам, коэффициент сжатия, сохранение под сгенерированными именами, отказ на `../` и абсолютных путях, тесты на вредоносные архивы |
| Неожиданный порядок шагов при импорте папки/zip | Средняя | Низкое | Натуральная сортировка по пути, просмотр и перестановка в ленте до создания урока |
