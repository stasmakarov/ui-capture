# Учебная платформа uitrainer — дизайн-документ (черновик на согласование)

Репозиторий по-прежнему называется `ui-capture`. Текущие имена пакетов, команды и схемы — в [design-document.md](design-document.md#имена-и-пакеты). Ниже исторический план; команды в нем приведены к текущему CLI. Обновлено по фактическому состоянию репозитория: версия 0.6.0 (Windows-студия 0.7.0), `tools/cli.ts` и остальные `tools/*` на месте, M1 и M2 закрыты (см. §8), фактические REST-пути — в §6. Состояние после PR #92–#97 (материалы курса, проверка в четыре глаза, закрытый Shadow DOM и cross-origin iframe, приглашения в группы, «Редактор шагов» на платформе, руководства пользователя) — в §12.

Автор: Grok Bot · Согласовал: Станислав Макаров · Дата: 04.11.2026 · Статус: согласован; M1 — 0.5.0, M2 (бэкенд Jmix, публикация из студии, ЖЦ урока) — 0.6.0

## 0. Что известно о текущем репозитории

Раздел обновлён по фактическому состоянию репозитория (0.6.0; Windows-студия 0.7.0). Исходно прочитано из `stanislav-makarov/ui-capture`, ветка `main`: `README.md`, `package.json`, `shared/lesson.ts`, `lessons/index.json`, дерево файлов.

Факты:
- `package.json`: версия `0.6.0` (у `desktop/package.json` — `0.7.0`), Node ≥ 22, React 19, Vite, Playwright, `rrweb-snapshot`, `@xenova/transformers` (локальный Whisper), `vite-plugin-singlefile`.
- Студия: `npm start` → `tools/cli.ts studio`, локальная страница `http://127.0.0.1:44731/`; запись с микрофоном, аудио режется по шагам, Whisper (`npx uitrainer whisper-download`) кладёт реплику в подсказку шага. Есть редактор шагов и «Скачать trainer.html».
- Конвейер: `captures/<id>/` (rrweb-снимок, замороженный HTML, скриншот 1280×800, журнал действий, `net/`-ресурсы) → `build:lessons` → `lessons/<id>/` (`lesson.json`, `screens/sN.html`, `original/`, `replay/`, `compare/`, `assets/`) + `lessons/index.json` (каталог).
- `trainer.html` — один файл через `vite-plugin-singlefile`: экраны в `iframe srcdoc`, картинки как `data:`, аудио внутри.
- Схема `lesson-schema/src/lesson.ts` (`shared/lesson.ts` только реэкспортирует), `schemaVersion: 1`:
  - `Lesson { id, title, description, sourceSite, viewport, screens[], steps[], meta }`;
  - `LessonScreen { id, title, url, html, screenshot, hotspots[], viewport }`;
  - `Hotspot { id, kind(input|textarea|select|button|link|tab|clickable), label, selector, box{x,y,width,height} }`;
  - `LessonStep { id, index, screenId, action(input|click|select|key), hotspotId, expectedValue, confirm(match|enter|null), nextScreenId, instruction, hint, errorText, audio?, narration? }`;
  - `meta { generatedAt, generator, stepCount, manuallyEditedSteps, autoStepRatio, fidelity[], warnings[], defaultRenderMode(dom|screenshot) }`.
- Логика плеера уже в `shared/lesson.ts`: `judge()` → `correct|wrong-target|wrong-value|ignore`, подсказка в режиме `try` после 2 ошибок на шаге, в `test` — только «Неверно.», `RuntimeState { mistakes, firstTryCorrect }`. Режим отрисовки `auto`: скриншот, если сходство < 85%.
- Режимы: Покажи / Попробуй / Проверь (`show|try|test`), переключатель Разметка/Скриншот.

Допущения (не проверено, пометка **[доп.]**):
- **[доп.]** `screen.html`, `screen.screenshot`, `step.audio` — относительные пути внутри папки урока (а не inline-контент); в `trainer.html` они инлайнятся при сборке.
- ~~**[доп.]** В видимом дереве нет `tools/cli.ts`, `tools/capture/*`, `tools/pack/*`~~ — устарело: файлы есть в репозитории (M1 закрыт).
- **[доп.]** Формат аудио — WAV (есть `shared/wav.ts`).

## 1. Цели и границы

Цель: превратить студию записи в контур «записал → опубликовал → назначил → прошёл → видно прогресс» для группы учеников (сценарии ЕИС zakupki.gov.ru и др.).

MVP:
- публикация урока из студии на платформу (токен, пакет `.zip`);
- неизменяемые версии урока, курсы из упорядоченных уроков;
- роли admin / trainer / student, группы;
- назначение курса пользователю или группе со сроком;
- React-портал ученика: «мои курсы», прохождение в трёх режимах, отправка попыток и событий шагов;
- отчёты тренера в Jmix: прогресс по группе/курсу, попытки, «трудные шаги»;
- экспорт офлайн `trainer.html` сохраняется;
- жизненный цикл урока (с проверкой) и курса (с ревизиями).

Развёртывание не зависит от хостинга: для разработки — Docker Compose (postgres, backend, portal за nginx, опционально MinIO); площадка выбирается позже.

Позже: xAPI/LRS, SCORM-экспорт, SSO (на старте только локальные учетки Jmix), уведомления по почте, сертификаты, мультиарендность, мобильная верстка портала, аналитика по тепловым картам ошибок.

AD/LDAP — **отложено** по решению пользователя: не входит в текущий этап и сейчас не планируется. Редактор шагов на платформе сделан, см. §12.

## 2. Архитектура

```mermaid
flowchart LR
  subgraph Win["Windows-компьютер тренера (российский IP)"]
    ST[studio/ Node+Playwright\nзапись, Whisper, редактор]
  end
  subgraph Server["Сервер платформы"]
    BE[platform-backend/ Jmix 2\nVaadin UI admin/trainer\nREST API + Authorization Server]
    DB[(PostgreSQL)]
    FS[(Хранилище файлов\nFileStorage → MinIO/S3)]
    SP[student-portal/ React SPA\nстатикой за nginx]
  end
  STU[Браузер ученика]
  ST -- "POST пакет урока\n(client credentials / PAT)" --> BE
  BE --> DB
  BE --> FS
  STU --> SP
  SP -- "REST + JWT" --> BE
  SP -- "ассеты урока (подписанные URL)" --> BE
```

Монорепозиторий (каталог клона по-прежнему `ui-capture`, продукт — uitrainer):
```
ui-capture/
  lesson-schema/        # общая схема: lesson.ts + JSON Schema (генерируется), тестовые уроки
  studio/               # текущий код: tools/, src/studio, bin/ (перенос без изменения логики)
  player/               # React-плеер (src/player, App) как пакет — используется studio, portal, trainer.html
  student-portal/       # React SPA: вход, курсы, прохождение, прогресс
  platform-backend/     # Jmix 2 (Gradle), Vaadin Flow, REST
  docs/                 # этот документ, ADR
```
npm workspaces для `lesson-schema`, `player`, `studio`, `student-portal`; Gradle — отдельно для `platform-backend`. Java-валидация пакета — по JSON Schema, сгенерированной из `lesson.ts` (одна правда — TS).

### 2.1. Запуск студии с платформы (дополнение, реализация в M2)

Тренер в кабинете платформы открывает курс и жмёт «Записать в студии». Платформа не шлёт долгоживущий токен в ссылке.

1. Сервер выпускает одноразовый короткоживущий `ticket` (минуты, один обмен, привязан к курсу и пользователю).
2. Платформа открывает `uitrainer://new?course=…&server=…&ticket=…`. Studio работает только на Windows; протокол `uitrainer://` регистрирует установщик NSIS (`studio/macos/` — устаревший каркас).
3. Студия обменивает ticket на обычный `StudioToken`/короткий JWT через платформу и запоминает `course`.
4. Если схема не открылась, платформа пингует `http://127.0.0.1:44731/api/health`. Ответ есть — передаёт то же задание локальному API студии. Нет ответа — показывает инструкцию: установить студию, `npm start`, повторить.
5. После «Стоп» тренер жмёт «Опубликовать на сервер»: студия собирает `.lesson.zip` (с `trainer.html` для предпросмотра) и отправляет его в этот курс как версию в статусе «Черновик» (`POST /api/lessons/import`, `Authorization: Bearer <StudioToken>`, `X-Course-Id`). Реализовано в M2 (0.6.0).

Разобрать ссылку без регистрации схемы: `npx uitrainer open-url "uitrainer://…"`.

Потоки:
1. **Запись**: студия → `captures/` → `lessons/<id>/` (как сейчас).
2. **Публикация**: студия собирает `<id>.lesson.zip` (`lesson.json` + `screens/` + `assets/` + аудио + скриншоты; без `captures/`, `compare/`, `replay/`) → `POST /api/lessons/import`. Бэкенд валидирует схему, считает SHA-256, раскладывает файлы, всегда создаёт `LessonVersion` в статусе «Черновик» (см. §4).
3. **Проверка и назначение**: версия проходит проверку и публикуется; тренер включает её в ревизию курса, публикует ревизию и назначает курс группе/пользователю со сроком.
4. **Прохождение**: портал получает `lesson.json` выбранной версии, плеер грузит экраны/аудио по URL с бэкенда, шлёт результаты шагов пакетами.
5. **Прогресс**: бэкенд закрывает `Attempt`, пересчитывает `CourseProgress`; тренер видит отчёты.

## 3. Модель данных (Jmix)

| Сущность | Ключевые атрибуты (тип) | Связи |
|---|---|---|
| `User` | username (String, uniq), fullName, email, active (Boolean) | роли — через Jmix `RoleAssignment`; M:N `Group` |
| `Group` | name (String), description | M:N `User` (members), M:1 `User` (owner trainer) |
| `Course` | code (String, uniq), title, description (Text), owner (User) | 1:N `CourseRevision` |
| `CourseRevision` | revisionNo (Integer), status (DRAFT/IN_REVIEW/REJECTED/PUBLISHED/CLOSED/ARCHIVED), reviewedBy, reviewComment, passPolicy (ALL_TEST_PASSED/ALL_COMPLETED), defaultPassScore (Integer %, по умолчанию 80), publishedAt, changeNote | M:1 `Course`, 1:N `CourseLesson` |
| `CourseLesson` | position (Integer), required (Boolean), requiredMode (SHOW/TRY/TEST), passScore (Integer %, nullable — иначе берётся из ревизии курса) | M:1 `CourseRevision`, M:1 `Lesson`, M:1 `LessonVersion` (зафиксированная, только PUBLISHED) |
| `Lesson` | externalId (String, uniq — `id` из lesson.json), title, sourceSite, owner (User), currentPublished (LessonVersion), archived (Boolean) | 1:N `LessonVersion` |
| `LessonVersion` | versionNo (Integer), schemaVersion (Integer), content (JSONB — lesson.json), contentSha256, stepCount, status (DRAFT/IN_REVIEW/REJECTED/PUBLISHED/ARCHIVED), uploadedBy, reviewedBy, publishedAt, reviewComment (Text), metaOverride (JSONB: title, description, hint/errorText-правки), defaultPassScore (Integer %, nullable), studioVersion (String) | M:1 `Lesson`, 1:N `LessonAsset`, 1:N `StepRef` |
| `StepRef` (проекция) | stepId (String), index (Integer), action, instructionShort | M:1 `LessonVersion` — только для отчётов |
| `LessonAsset` | path (String, относительный в пакете), file (FileRef), mime, size, sha256 | M:1 `LessonVersion` |
| `Assignment` | dueDate (LocalDate), assignedAt, status (ACTIVE/CANCELLED) | M:1 `Course` (запись идёт на текущую опубликованную ревизию); M:1 `User` **или** M:1 `Group` (ровно одно), M:1 assignedBy |
| `Enrollment` | startedAt, completedAt, status (NOT_STARTED/IN_PROGRESS/COMPLETED/OVERDUE) | M:1 `User`, M:1 `CourseRevision` (зафиксирована на момент записи), M:1 `Assignment` (источник) |
| `Attempt` | mode (SHOW/TRY/TEST), renderMode (DOM/SCREENSHOT), status (IN_PROGRESS/FINISHED/ABANDONED), startedAt, finishedAt, durationMs, mistakes, firstTryCorrect, score (Integer %), passScoreApplied (Integer %), passed (Boolean), clientId (UUID, идемпотентность) | M:1 `User`, M:1 `LessonVersion`, M:1 `Enrollment` (nullable) |
| `StepResult` (вместо `StepEvent`) | stepId (String), stepIndex (Integer), correct (Boolean — шаг пройден), firstTry (Boolean), wrongCount (Integer), wrongTargetCount, wrongValueCount (Integer), hintShown (Boolean), timeMs (Long), completedAt | M:1 `Attempt`; одна строка на шаг. **Введённые учеником значения не хранятся.** |
| `LessonCompletion` | completedAt, source (ATTEMPT/MIGRATED), score (Integer %, nullable) | M:1 `Enrollment`, M:1 `Lesson`, M:1 `LessonVersion` (по которой засчитано), M:1 `Attempt` (nullable) |
| `EnrollmentMigration` | fromRevision, toRevision (CourseRevision), performedBy (User), performedAt, comment | 1:N `MigrationDecision`, M:N `Enrollment` (переведённые) |
| `MigrationDecision` | lesson (Lesson), fromVersion, toVersion (LessonVersion), decision (CREDIT/RETAKE), enrollment (nullable — переопределение для конкретного ученика) | M:1 `EnrollmentMigration` |
| `CourseProgress` | completedLessons, totalLessons, percent, bestScoreAvg, lastActivityAt, completed (Boolean) | 1:1 `Enrollment` (денормализация для отчётов) |
| `LifecycleTransition` | entityType (LESSON_VERSION/COURSE_REVISION), entityId (UUID), fromStatus, toStatus, actor (User), selfApproved (Boolean), at (OffsetDateTime), comment (Text) | аудит переходов; только вставка |
| `StudioToken` | name, tokenHash, expiresAt, lastUsedAt | M:1 `User` (тренер-владелец) |

`score` для Test: `firstTryCorrect / stepCount × 100` (как в `RuntimeState`; подтверждено). Порог: `CourseLesson.passScore` → `CourseRevision.defaultPassScore` → `LessonVersion.defaultPassScore` → 80%. Применённый порог пишется в `Attempt.passScoreApplied`, чтобы смена настроек не меняла задним числом прошлые результаты.

```mermaid
erDiagram
  USER }o--o{ GROUP : member
  COURSE ||--o{ COURSE_REVISION : revisions
  COURSE_REVISION ||--o{ COURSE_LESSON : contains
  LESSON ||--o{ LESSON_VERSION : has
  COURSE_LESSON }o--|| LESSON_VERSION : pins
  LESSON_VERSION ||--o{ LESSON_ASSET : files
  LESSON_VERSION ||--o{ STEP_REF : steps
  ASSIGNMENT }o--|| COURSE : of
  ASSIGNMENT }o--o| USER : to
  ASSIGNMENT }o--o| GROUP : to
  ENROLLMENT }o--|| USER : student
  ENROLLMENT }o--|| COURSE_REVISION : pinned
  ENROLLMENT }o--o| ASSIGNMENT : from
  ENROLLMENT ||--|| COURSE_PROGRESS : progress
  ENROLLMENT ||--o{ LESSON_COMPLETION : completed
  ENROLLMENT_MIGRATION ||--o{ MIGRATION_DECISION : decisions
  ENROLLMENT_MIGRATION }o--o{ ENROLLMENT : moves
  ATTEMPT }o--|| USER : by
  ATTEMPT }o--|| LESSON_VERSION : on
  ATTEMPT }o--o| ENROLLMENT : within
  ATTEMPT ||--o{ STEP_RESULT : steps
  USER ||--o{ LIFECYCLE_TRANSITION : actor
  STUDIO_TOKEN }o--|| USER : owner
```

**Шаги: JSON или реляционно.** Решение — `lesson.json` целиком в `JSONB` в неизменяемой `LessonVersion`, плюс тонкая проекция `StepRef` для отчётов.
- Схему владеет TS-код студии/плеера; дублировать её в JPA = двойная поддержка и риск расхождения при `schemaVersion: 2`.
- Опубликованная версия неизменяема — нормализация ради редактирования не нужна; правка = новая версия из студии или новый черновик версии из «Редактора шагов» на платформе (§12).
- Плееру нужен ровно этот JSON — отдаём без сборки.
- Отчётам («на каком шаге ошибаются») хватает `StepRef` + `StepResult.stepId`.
- Тексты шагов (`instruction`, `hint`, `expectedValue`), действие, подпись и рамку hotspot, порядок и состав шагов можно поправить в черновике на платформе в «Редакторе шагов» (`LessonStepEditorView`, `LessonStepEditorService`): правка пишется прямо в `content` черновика, `StepRef` пересоздается. Для опубликованной версии или версии на проверке редактор создает новый черновик версии с копией файлов.

**Хранение файлов.** Экраны 1–2,5 МБ HTML, ассеты, аудио: урок ≈ 5–15 МБ. MVP — Jmix `FileStorage` с локальной ФС (просто, бэкап вместе с томом); интерфейс тот же, поэтому переход на MinIO/S3 (`jmix-awsfs`) — конфигурацией, без изменения модели. Дедупликация по `sha256` внутри версии; между версиями — позже.

## 4. Жизненные циклы

Проверка обязательна и для версий урока, и для ревизий курса. Одобрять может **reviewer** (ресурсная роль Jmix, выдает admin), admin или **сам автор/владелец** — самоодобрение разрешено по умолчанию; контроль обеспечивается записью перехода в `LifecycleTransition` (кто, когда, комментарий; в журнале помечается `selfApproved=true`). Правило «четырех глаз» реализовано необязательной настройкой `PlatformSettings.requireFourEyesReview` (по умолчанию `false`, меняет администратор в «Администрирование → Настройки»): при включении автор не может сам опубликовать свой черновик урока, курса или редакции, см. §12.

### 4.1. Версия урока (`LessonVersion.status`)

```mermaid
stateDiagram-v2
  [*] --> Черновик: загрузка из студии / ручная загрузка пакета
  Черновик --> На_проверке: тренер-автор «Отправить на проверку»
  На_проверке --> Опубликован: автор/reviewer/admin «Одобрить»
  На_проверке --> Отклонён: автор/reviewer/admin «Вернуть на доработку» (комментарий обязателен)
  Отклонён --> Черновик: автор «Взять в работу»
  Черновик --> [*]: автор «Удалить черновик»
  Опубликован --> Архив: автор/admin «В архив»
  Архив --> Опубликован: admin «Восстановить»
```

| Состояние | Что можно менять | Кто видит | Можно включить в курс |
|---|---|---|---|
| Черновик | тексты и шаги в «Редакторе шагов» (instruction, hint, ожидаемое значение, действие, hotspot, порядок и состав шагов), `defaultPassScore`; удалить; заменить пакет нельзя — новая загрузка = новый черновик | автор, reviewer, admin; предпросмотр в Vaadin | нет |
| На проверке | ничего (только комментарий проверяющего) | автор, reviewer, admin | нет |
| Отклонён | ничего; комментарий виден автору | автор, reviewer, admin | нет |
| Опубликован | ничего (неизменяем); только перевод в архив | все, у кого есть доступ к курсу | да |
| Архив | ничего | автор, admin; ученики — только в уже закреплённых ревизиях | нет (в новые ревизии) |

Правила:
- Загрузка из студии **всегда** создаёт новую версию в «Черновике» с `versionNo = max + 1`; если `sha256` совпадает с существующей версией — 409 и ссылка на неё. Студия может сразу запросить «Отправить на проверку» (флаг `submitForReview=true`).
- Одновременно у урока может быть несколько черновиков, но в «На проверке» — не более одного.
- Публикация новой версии **не** меняет курсы автоматически (см. 4.2); у `Lesson.currentPublished` меняется ссылка, тренеру курсов, где урок есть, показывается отметка «есть новая версия».
- Архивирование версии, закреплённой в опубликованной ревизии курса, разрешено: незавершённые и будущие прохождения в этой ревизии продолжают работать (файлы не удаляются); предупреждение тренеру курса.
- Незавершённые попытки: попытка всегда привязана к конкретной `LessonVersion` и доигрывается на ней при любых переходах; попытки в статусе `IN_PROGRESS` старше 24 ч помечаются `ABANDONED` фоновой задачей.
- Каждый переход пишется в `LifecycleTransition`.

### 4.2. Курс (`CourseRevision.status`)

Курс — контейнер; содержимое версионируется **ревизиями**. Ревизия закрепляет конкретные `LessonVersion`.

```mermaid
stateDiagram-v2
  [*] --> Черновик: «Создать курс» / «Новая ревизия» (копия текущей)
  Черновик --> На_проверке: владелец «Отправить на проверку» (все уроки PUBLISHED)
  На_проверке --> Опубликован: владелец/reviewer/admin «Одобрить»
  На_проверке --> Отклонён: владелец/reviewer/admin «Вернуть на доработку» (комментарий обязателен)
  Отклонён --> Черновик: владелец «Взять в работу»
  Черновик --> [*]: владелец «Удалить черновик ревизии»
  Опубликован --> Закрыт_для_записи: владелец/admin «Закрыть запись»
  Закрыт_для_записи --> Опубликован: владелец/admin «Открыть запись»
  Опубликован --> Архив: публикация следующей ревизии (автоматически) или «В архив»
  Закрыт_для_записи --> Архив: владелец/admin «В архив»
```

| Состояние | Что можно менять | Новые назначения/записи | Прохождение |
|---|---|---|---|
| Черновик | состав и порядок уроков, версии, `required`, `requiredMode`, пороги, название, описание | нет | нет (предпросмотр тренера) |
| На проверке | ничего (комментарий проверяющего); предпросмотр курса целиком | нет | нет |
| Отклонён | ничего; комментарий виден владельцу | нет | нет |
| Опубликован | только срок в назначениях; состав, название, пороги — нет (через новую ревизию) | да | да |
| Закрыт для записи | как выше | нет; существующие назначения действуют | да, до завершения/срока |
| Архив | ничего | нет | записанные ранее могут доиграть, если `allowFinishAfterArchive=true` (по умолчанию да); в портале — «Курс архивирован» |

Переходы ревизии курса — через `CourseLifecycleService`, каждый пишется в `LifecycleTransition`. При «Одобрить» повторно проверяется, что все закреплённые версии уроков в статусе «Опубликован». Одновременно у курса не более одной ревизии «На проверке».

Как новая версия урока попадает в курс — **только явным действием тренера**:
1. Тренер видит «есть новая версия» у урока в курсе и нажимает «Обновить урок в курсе» (или «Новая ревизия»).
2. Если черновика ревизии нет — создаётся копия опубликованной (`revisionNo + 1`) с заменой версии урока; можно заменить несколько уроков сразу.
3. Публикация новой ревизии переводит предыдущую опубликованную в «Архив» (у курса одна опубликованная ревизия).

Ученики и прогресс при смене ревизии:
- `Assignment` указывает на курс: новые записи (и ещё не начавшие — `NOT_STARTED`) переходят на текущую опубликованную ревизию.
- Начавшие (`IN_PROGRESS`) остаются на своей ревизии до конца, пока тренер не выполнит «Перевести на новую ревизию».
- **Перевод — решение тренера.** Мастер перевода показывает, чем ревизии отличаются: уроки без изменений (та же `LessonVersion`) засчитываются автоматически; удалённые уроки выпадают из прогресса; новые уроки не пройдены. Для каждого урока, у которого **сменилась версия**, тренер выбирает «засчитать» или «пройти заново» — для всей выборки сразу и, при необходимости, отдельно для конкретного ученика. Выбор сохраняется в `EnrollmentMigration` / `MigrationDecision`, засчитанное переносом помечается в `LessonCompletion.source = MIGRATED`.
- Завершившие (`COMPLETED`) сохраняют статус и ревизию; повторное прохождение не требуется. Отчёт показывает ревизию, по которой засчитано.

## 5. Роли и права

Ресурсные роли (Jmix `@ResourceRole`) и строковые (`@RowLevelRole`):

| Объект / действие | admin | reviewer | trainer | student |
|---|---|---|---|---|
| Пользователи, группы: CRUD | всё | — | читать; группы — только свои (owner) | — |
| Назначение ролей | да | нет | нет | нет |
| Урок: загрузка черновика, правка текстов черновика, «на проверку», удалить черновик | всё | — | свои уроки | — |
| Версия урока: одобрить / вернуть на доработку | да | да | свои (самоодобрение) | — |
| Версия: в архив / восстановить | да / да | — | свои / нет | — |
| Курс: создать, черновик ревизии, обновить урок, «на проверку», закрыть запись, архив | всё | читать | свои курсы | читать назначенные (только опубликованные/доигрываемые) |
| Ревизия курса: одобрить / вернуть на доработку | да | да | свои (самоодобрение) | — |
| Assignment: создать/отменить | всё | — | свои группы и курсы | — |
| Перевод на новую ревизию (решения «засчитать»/«пройти заново») | всё | — | свои курсы и группы | — |
| Attempt / StepResult | читать всё | — | читать по своим группам | создать/читать только свои |
| CourseProgress / отчёты | всё | — | по своим группам | только свой |
| LifecycleTransition (журнал) | читать всё | читать по урокам и курсам | читать по своим урокам/курсам | — |
| StudioToken | всё | — | свои | — |
| Vaadin UI | все экраны | очередь «На проверке» (уроки и курсы), предпросмотр | курсы, уроки, группы, отчёты | нет (только портал) |

Row-level: `trainer` — `{E}.owner = :current_user` для `Group`, `Course`, `Lesson` (и через них `CourseRevision`, `LessonVersion`); для `Attempt` — `{E}.user in (select m from Group g join g.members m where g.owner = :current_user)`. `student` — `{E}.user = :current_user` для `Attempt`, `Enrollment`, `CourseProgress`. Переходы ЖЦ выполняются только через сервисы `LessonLifecycleService` / `CourseLifecycleService`, которые проверяют роль, текущее состояние и пишут журнал; прямое изменение `status` в UI/REST запрещено (атрибут read-only в ролях). Доступ ученика к `LessonVersion` проверяется в сервисе (есть `Enrollment` на ревизию с этой версией).

## 6. REST API

> **Обновлено по факту реализации на `main` (волны Student Portal, PR #54–#60):** студия по-прежнему на `/api/lessons/import`, `/api/studio/exchange`, `/api/studio/whoami`, `/api/version`. Портал ученика реализован на **`/api/v1/**`** (`StudentPortalController`, OAuth2 PKCE, public client `student-portal`). REST перевода групп на новую ревизию в MVP нет — мастер Vaadin `GroupRevisionMigrationView` вызывает `GroupRevisionMigrationService` напрямую; сквозной сценарий портала + миграции покрыт `PortalRevisionMigrationApiTest`.

Аутентификация — Jmix Authorization Server (Spring Authorization Server), JWT:
- **Портал**: Authorization Code + PKCE, public client `student-portal`, access 15 мин, refresh 8 ч. Учетки — локальные пользователи Jmix (AD/LDAP отложено по решению пользователя, см. §12).
- **Студия**: персональный `StudioToken` (opaque, хэш в БД, срок, отзыв) в `Authorization: Bearer`; обмен тикета на токен — через `POST /api/studio/exchange`. **Решение:** в MVP — персональный отзываемый токен (выпуск/отзыв тренером в Vaadin, показывается один раз, срок по умолчанию 90 дней). Причины: студия — локальный CLI/страница без пользовательского входа, токен проще и не требует браузерного редиректа на `127.0.0.1`. Device Code flow — после MVP.

Студия → платформа (фактически в 0.6.0):
| Метод | Путь | Назначение |
|---|---|---|
| POST | `/api/lessons/import` | `.lesson.zip` в теле (`application/zip`) или multipart-поле `file`; Bearer-токен, необязательный `X-Course-Id`. 201 → `{lessonId, versionNo}`, черновик или новая версия |
| POST | `/api/studio/exchange` | обмен одноразового тикета на персональный токен студии (`{ticket, port}` → `{token, username, courseId, courseTitle}`) |
| GET | `/api/studio/whoami` | проверка токена |

Студия → платформа (план, не реализовано в 0.6.0):
| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/v1/studio/ping` | проверка токена, версия схемы, лимит размера |
| GET | `/api/v1/studio/lessons?externalId=` | есть ли урок, версии и их статусы, sha, комментарий отклонения |
| POST | `/api/v1/studio/lessons/{externalId}/versions` | multipart `package.zip` (+ `Idempotency-Key`, `submitForReview`); 201 → `{lessonId, versionNo, status: DRAFT\|IN_REVIEW}`; 409 при совпадении sha |
| POST | `/api/v1/studio/lessons/{externalId}/versions/{n}/submit` | Черновик → На проверке |

Переходы ЖЦ (план; для Vaadin это вызовы тех же сервисов, REST — для автоматизации и студии):
| Метод | Путь | Кто |
|---|---|---|
| POST | `/api/v1/lesson-versions/{id}/transitions` `{action: submit\|approve\|reject\|reopen\|archive\|restore, comment}` | по матрице §5 (approve/reject — в т. ч. автор) |
| POST | `/api/v1/courses/{id}/revisions` (новый черновик ревизии, копия текущей) | trainer-владелец, admin |
| POST | `/api/v1/course-revisions/{id}/lessons/{lessonId}/upgrade` `{lessonVersionId}` | trainer-владелец, admin |
| POST | `/api/v1/course-revisions/{id}/transitions` `{action: submit\|approve\|reject\|reopen\|close\|open\|archive, comment}` | владелец, reviewer (approve/reject), admin |
| GET | `/api/v1/course-revisions/{id}/migration-preview?from={revId}` | список уроков: unchanged/changed/added/removed и затронутые ученики |
| POST | `/api/v1/course-revisions/{id}/migrations` `{fromRevisionId, enrollmentIds[], decisions:[{lessonId, decision: CREDIT\|RETAKE}], overrides:[{enrollmentId, lessonId, decision}], comment}` | владелец, admin |
| GET | `/api/v1/course-revisions/{id}/migrations` | история переводов с решениями |
| GET | `/api/v1/{lesson-versions\|course-revisions}/{id}/history` | журнал переходов |

Ручная загрузка `package.zip` — в Vaadin-экране «Уроки».

Портал → платформа (**реализовано**, `StudentPortalController` + `PortalAuthAndApiTest`, `PortalRevisionMigrationApiTest`):
| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/v1/me` | профиль, роли |
| GET | `/api/v1/me/courses` | назначенные курсы (статус, срок `dueDate`, прогресс; просрочка → `OVERDUE`) |
| GET | `/api/v1/me/courses/{courseId}?groupId=` | уроки **закреплённой** ревизии группы (`courseRevisionNumber`), статус и порог каждого |
| GET | `/api/v1/lesson-versions/{id}/content` | `lesson.json` (ETag = sha; заголовки `X-Asset-Token` для файлов) |
| GET | `/api/v1/lesson-versions/{id}/files/{path}` | экраны/аудио/картинки (Bearer или подпись `uid`/`exp`/`sig`; `AssetSignatureService`) |
| POST | `/api/v1/attempts` | старт: `{lessonVersionId, groupId, mode, renderMode, clientId}`; идемпотентность по `clientId` (`AttemptService`) |
| POST | `/api/v1/attempts/{id}/step-results` | пакет шагов → `StepResult` |
| POST | `/api/v1/attempts/{id}/finish` | `{durationMs}` → `score`, `passed`, `LessonCompletion` |
| GET | `/api/v1/me/progress` | сводка по курсам и недавним попыткам |

## 7. Портал ученика и прохождение

- `student-portal` использует пакет `player/` (текущий `Stage.tsx` + `reduceLesson`), меняется только источник данных: `LessonSource` — `InlineSource` (trainer.html, data:/srcdoc) и `HttpSource` (URL бэкенда).
- Экраны: `iframe` с `srcdoc` из `files/screens/sN.html` либо `src` на тот же origin; относительные ссылки на ассеты переписываются на `/files/...` при приёме пакета (**[доп.]** — проверить, как builder пишет пути в HTML экрана). `sandbox` без `allow-scripts`.
- Доступ к файлам: короткоживущий подписанный URL (для `<audio>`/`<img>`, которые не шлют заголовок авторизации).
- Результаты шагов: обёртка над `reduceLesson` агрегирует по шагу `wrongCount` (по вердиктам `wrong-target`/`wrong-value`), `hintShown` (сработал `hintFor`), `firstTry`, время шага. Значения ввода в отчёт не попадают и на сервер не отправляются. Очередь в `localStorage`, идемпотентность по `clientId`.
- Засчитывание: урок выполнен, если есть `Attempt.passed` в `requiredMode` (по умолчанию TEST) с порогом из §3. Show/Try пишутся, на прохождение не влияют.
- Курс в «Архиве» или урок в архивной версии — доигрывается по закреплённой версии; новые попытки в курсе «Закрыт для записи» разрешены уже записанным.
- Офлайн `trainer.html`. **Решение:** в MVP собирается только в студии (как сейчас); серверная сборка по ревизии курса — после MVP. Причины: сборка — Node-инструмент (`vite-plugin-singlefile`), на сервере понадобится отдельный Node-воркер/контейнер и очередь задач для файлов 10+ МБ; онлайн-прохождение покрывает портал, а офлайн-файл нужен редко. Для курса в студии добавляется команда `uitrainer pack --course <id>`: скачивает опубликованные версии ревизии по API и собирает файл. Офлайн-прохождения не засчитываются.
- xAPI позже: `Attempt`/`StepResult` маппятся в statements (`attempted`, `passed/failed`, `completed`); отправка в LRS — outbox на бэкенде.

## 8. Итерации MVP

Оценки ниже — в часах работы агента (Cursor Agent): написание кода, тестов, скриншотов и прогон сборки. Время человека на ревью, демо и решения сюда не входит. Жизненные циклы добавляют ≈2–3 ч, проверка курса и мастер перевода с решениями тренера — ещё ≈2–3 ч.

1. **M1 — монорепо и схема (≈3–4 ч агента, выполнено в 0.5.0)** Перенос в `studio/`, `player/`, `lesson-schema/` без изменения поведения; **техзадача:** сверить фактические пути экранов/аудио в `lesson.json` и наличие `tools/cli.ts`, `tools/capture/*`, `tools/pack/*` (в просмотренном дереве их нет, а `package.json` на них ссылается); JSON Schema из `lesson.ts`; команда `uitrainer package <id>` → `.lesson.zip`; Docker Compose для dev. *Демо:* старые команды и `trainer.html` работают, пакет валидируется.
2. **M2 — бэкенд, публикация и ЖЦ урока (≈5–7 ч агента, выполнено в 0.6.0; `metaOverride` и отдельная очередь «На проверке» перенесены в M3 — пока это фильтр статуса в списке)** Jmix-проект, сущности, роли (admin/reviewer/trainer), FileStorage, `StudioToken`, загрузка из студии → черновик, `metaOverride`, очередь «На проверке», одобрение (включая самоодобрение)/отклонение с комментарием, журнал переходов, предпросмотр в Vaadin, выпуск/отзыв токена студии. Сюда же запуск с кнопки «Записать в студии»: `uitrainer://` (одноразовый ticket), запасной путь через `127.0.0.1:44731`, после «Стоп» черновик в выбранный курс (§2.1). *Демо:* записал в Studio на Windows → черновик → на проверку → возврат с комментарием → исправленная версия одобрена автором, переход виден в журнале.
3. **M3 — курсы с ревизиями, портал и прохождение (выполнено волной 1 Student Portal, PR #54–#58)** ЖЦ ревизий курса (`CourseRevisionService`, `CourseRevision` / `CourseRevisionLesson`), закрепление ревизии в `GroupCourse` при активации группы (`GroupAssignmentListener`), Authorization Server + PKCE для `student-portal`, REST `/api/v1/**`, попытки `Attempt` / `StepResult` / `LessonCompletion` (`AttemptService`), React-портал с `player/` (`LessonSource`, `HttpSource`, `AttemptReporter`). Тесты: `PortalAuthAndApiTest`, `npm run test:portal:e2e` (`student-portal/e2e/portal.e2e.test.ts`). *Демо закрыто:* ученик проходит «Проверь» через портал; группа остаётся на ревизии 1 после публикации ревизии 2.
4. **M4 — прогресс, перевод и отчёты (выполнено волной 2 Student Portal, PR #59–#60 и фаза 3)** Прогресс группы с `dueDate` и `OVERDUE` (`GroupProgressService`), мастер перевода `GroupRevisionMigrationView` + `GroupRevisionMigrationService` (CREDIT/RETAKE по уроку и per-student override, аудит `GroupRevisionMigration`), отчёты `TrainerReportView` + `TrainerReportService` (матрица, трудные шаги, CSV через `CsvExport`), Playwright E2E отчётов в CI. Тесты: `CourseRevisionServiceTest`, `GroupRevisionMigrationServiceTest`, `TrainerReportServiceTest`, `PortalRevisionMigrationApiTest`. *Демо закрыто:* перевод группы на ревизию 2 с зачётом/пересдачей и отражением в CSV.

Итого ≈ 25–35 ч работы агента. Плюс на каждый этап ≈1–2 ч человека на ревью и приемку демо; инфраструктура (хостинг) — отдельно; AD/LDAP отложено по решению пользователя.

## 9. Риски

- Размер уроков (HTML экранов до 2,5 МБ, урок до ~15 МБ) — gzip и immutable-кеш.
- Служебные данные на снимках экранов ЕИС — политика хранения и доступа к файлам уроков (введённые учеником значения не храним).
- Расхождение схемы TS ↔ Java при `schemaVersion: 2` — валидация только по сгенерированной JSON Schema, контрактные тесты.
- Сложность ревизий курса для тренера (лишние ревизии, путаница «какую версию видит ученик») — явная отметка «есть новая версия» и подсказки в UI.
- Самоодобрение снижает реальный контроль качества — компенсируется журналом переходов и отметкой `selfApproved` в отчётах; при росте команды включается «четыре глаза» настройкой.
- Дерево репозитория расходится с `package.json` (нет `tools/cli.ts` и др.) — техзадача M1.

## 10. Принятые решения и открытые вопросы

Решения (04.11.2026): хостинг выбирается позже (dev — Docker Compose); ЖЦ урока и курса с обязательной проверкой и самоодобрением; оценка Test = `firstTryCorrect / stepCount`, порог — настройка урока/курса; AD/LDAP — отложено по решению пользователя, в текущий этап не входит; храним только результат шага; перенос прогресса при смене версии урока — решение тренера; студия — персональный отзываемый токен; `trainer.html` в MVP собирается только студией.

Открытых вопросов к Станиславу нет. Техническая сверка путей и `tools/*` выполнена в M1, см. `docs/m1-paths.md`.

## 11. Волны Student Portal (статус на `main`)

Краткая карта того, что уже в репозитории после волн 1–2 (см. PR #54–#60 и интеграционный тест `PortalRevisionMigrationApiTest`).

### Волна 1 (PR #54–#58) — портал, попытки, отчётный фундамент

| Область | Реализация | Проверка |
|---|---|---|
| Модель прохождения | `Attempt`, `StepResult`, `LessonCompletion`, идемпотентный `clientId` | `AttemptServiceTest`, `PortalAuthAndApiTest` |
| Сроки и просрочка | `GroupCourse.dueDate`, статус `OVERDUE` в прогрессе группы | `GroupProgressDeadlineTest` |
| OAuth2 + REST портала | PKCE, JWT, `StudentPortalController` `/api/v1/**`, подписанные URL ассетов | `PortalAuthAndApiTest` |
| Плеер в портале | `player/src/lessonSource.ts` (`HttpSource`), `attemptReporter.ts` | `npm test`, E2E портала |
| React-портал | `student-portal/` (Vite, `auth.ts`, `api.ts`, прохождение уроков) | `npm run build:portal`, `npm run test:portal:e2e` |
| Отчёты тренера (база) | `TrainerReportView`, `TrainerReportService`, CSV, Playwright | `TrainerReportServiceTest`, CI |

### Волна 2 (PR #59–#60, фаза 3) — ревизии курса и миграция группы

| Область | Реализация | Проверка |
|---|---|---|
| Ревизии курса | `CourseRevision`, `CourseRevisionLesson`, `CourseRevisionService`, Vaadin `CourseDetailView` | `CourseRevisionServiceTest` |
| Закрепление ревизии | `GroupCourse.courseRevision` при активации; «живой» состав при `null` | `CourseRevisionServiceTest` (`pinnedGroupKeepsRevisionOne…`) |
| Миграция группы | `GroupRevisionMigrationService`, мастер `GroupRevisionMigrationView`, `GroupRevisionMigration` | `GroupRevisionMigrationServiceTest` |
| Сквозной REST-сценарий | Два студента, pinning, CREDIT/RETAKE, доработка через `/api/v1/attempts` | `PortalRevisionMigrationApiTest` |

Команды верификации из корня монорепозитория: `./platform-backend/gradlew test`; `npx tsc -b`; `npm test`; `npm run build:portal`; `npm run test:portal:e2e`.

## 12. Что добавлено после волн Student Portal (статус на `main`, `bea28c0`)

Раздел фиксирует функции, влитые в `main` после §11, по фактическому коду. Пошаговые инструкции для пользователей — в [user-guide-teachers.md](user-guide-teachers.md) и [user-guide-students.md](user-guide-students.md).

| Функция | Реализация | Хранение / API | Проверка |
|---|---|---|---|
| Библиотека материалов курса (PR #92, `a4302be`) | `CourseMaterial`, `CourseMaterialType` (`FILE` / `LINK`), `CourseMaterialService`, `CourseMaterialRules`, `CourseMaterialAccess`; вкладка «Материалы» в `CourseDetailView`, `CourseMaterialDetailView`. Файл до 50 МБ, разрешенные расширения pdf, doc(x), xls(x), ppt(x), txt, csv, png, jpg, jpeg, webp, zip, rar, 7z, odt, ods, rtf; исполняемые файлы и html/svg/js запрещены; ссылка только `http://` или `https://`. Материалы привязаны к курсу целиком, а не к редакции | Liquibase `054-course-materials.xml`, таблица `UIC_COURSE_MATERIAL`; список приходит в поле `materials` ответа о курсе; скачивание — `CourseMaterialDownloadController`: `/api/v1/courses/{courseId}/materials/{materialId}/download`, `/api/v1/me/courses/{courseId}/materials/{materialId}/download`, `/api/portal/courses/{courseId}/materials/{materialId}/download`, для открытых курсов — `/api/public/courses/{courseId}/materials/{materialId}/download` и `/api/v1/public/courses/{courseId}/materials/{materialId}/download`. Портал: блок «Материалы курса» (`student-portal/src/CourseMaterials.tsx`) | `CourseMaterialServiceTest`, `CourseMaterialRulesTest`, `CourseMaterialApiTest`, `CourseMaterials.test.tsx` |
| Необязательный режим проверки в четыре глаза (PR #93, `042daab`) | `PlatformSettings.requireFourEyesReview` (по умолчанию `false`), `PlatformSettingsService`, `FourEyesReview`; экран «Администрирование → Настройки» (`PlatformSettingsView`, маршрут `settings`, только администратор). При включенном режиме автор черновика урока, курса или редакции не может опубликовать его сам: материал отправляют на проверку, публикует другой проверяющий, директор или администратор. Автором считается владелец/автор, создатель, загрузивший версию или отправивший на проверку (`submittedBy`, последний переход в «На проверке»). Публикацию блокируют `LessonLifecycleService`, `CourseLifecycleService`, `CourseRevisionService`; подсказка показывается в карточке урока/курса и в очереди проверки | Liquibase `055-four-eyes-review.xml`: таблица `UIC_PLATFORM_SETTINGS`, колонка `UIC_LIFECYCLE_TRANSITION.SELF_APPROVED`, колонки `SUBMITTED_BY` в `UIC_COURSE` и `UIC_COURSE_REVISION`. Настройки `platform.review.allowSelfApprove` из §4 в коде нет | `FourEyesReviewTest` |
| Закрытый Shadow DOM и cross-origin iframe (PR #94, `9d29237`) | `shared/shadowRoots.ts`: перехват `Element.prototype.attachShadow` с сохранением корней в `WeakMap` (отдельно для каждого окна), запасной путь `chrome.dom.openOrClosedShadowRoot`; `el.shadowRoot` для кода страницы не меняется. Замороженный экран сохраняет и декларативный `<template shadowrootmode>`. `tools/capture/frameCapture.ts`: обход всех `page.frames()`, для фреймов, недоступных родителю, селекторы получают префикс цепочки фреймов (` >> `), координаты переводятся в систему координат viewport страницы (`frameOffset`: положение элемента фрейма плюс рамка и отступы). Содержимое дочерних фреймов встраивается в замороженный экран через `srcdoc`; если фрейм нельзя прочитать, вместо него вставляется его скриншот. Расширение MV3 внедряет скрипты записи во все фреймы вкладки (`allFrames: true`) | — | `tools/capture/shadowFrame.e2e.test.ts`, `shared/frozenDom.test.ts`, `tools/capture/composedRecord.test.ts` |
| Приглашения в учебные группы по ссылке и коду (PR #95, `67f1e91`) | `StudyGroupInvite`, `StudyGroupInviteService`, панель `StudyGroupInvitePanel` на вкладке «Приглашения» карточки группы: «Создать приглашение», «Копировать код», «Копировать ссылку», «Отозвать», «Создать новое»; необязательные «Действует до» и «Лимит использований». Код — 8 символов из алфавита без похожих знаков. Создавать приглашения может владелец группы, директор или администратор; закрытая группа по приглашению не принимает. Портал: страница `/join/:code` (`JoinInviteView`), блок «Вступить по коду» в кабинете (`JoinByCode`), регистрация с `inviteCode` | Liquibase `056-study-group-invites.xml`, таблица `UIC_STUDY_GROUP_INVITE` (`CODE` уникален, `ACTIVE`, `EXPIRES_AT`, `MAX_USES`, `USED_COUNT`). `GET /api/v1/public/invites/{code}` — предпросмотр (`PublicInviteController`), `POST /api/v1/me/invites/{code}/join` — вступление. Полная ссылка строится от `UITRAINER_PORTAL_URL` | `StudyGroupInviteServiceTest`, `StudyGroupInviteApiTest`, `JoinInvite.test.tsx` |
| «Редактор шагов» на платформе (PR #96, `bea28c0`) | `LessonStepEditorView` (маршрут `lessons/:id/steps`), кнопка «Редактор шагов» в карточке урока. `LessonStepEditorService`: правка на месте, если текущая версия — редактируемый черновик; для опубликованной версии или версии на проверке — `cloneCurrentToDraft`: новый черновик версии с копией файлов и `StepRef`, урок «На проверке» возвращается в «Черновик», переход пишется в журнал. Можно менять инструкцию, подсказку, ожидаемое значение, действие, подпись и рамку hotspot, порядок и состав шагов (хотя бы один шаг остается). Перед сохранением `lesson.json` проверяется `LessonJsonValidator`, пересчитываются `contentSha256` и `stepCount`, проекция `StepRef` пересоздается. Править могут автор урока, владелец курса, директор и администратор; архивный урок и урок архивного курса — нет | Без новой миграции; запись черновика идет через `LessonVersionImmutability.runDraftEdit` | `LessonStepEditorServiceTest` |
| Руководства пользователя (PR #97, `a60ed5f`) | [user-guide-teachers.md](user-guide-teachers.md) — платформа, роли, запись в Studio, курсы, материалы, группы, приглашения, аналитика; [user-guide-students.md](user-guide-students.md) — вход, вступление по коду или ссылке, режимы «Покажи» / «Попробуй» / «Проверь», материалы курса | — | — |

Решения по объему:
- **AD/LDAP — отложено** по решению пользователя: интеграция не входит в текущий этап и сейчас не планируется. Учетные записи остаются локальными пользователями Jmix.
- **Studio — только Windows.** Установщик собирается для Windows (Electron + NSIS, workflow `studio-windows`, артефакт `uitrainer-studio-windows`); сборки Studio для macOS и Linux не являются целевыми. Каталог `studio/macos/` — устаревший каркас.
- Редактор шагов в веб-интерфейсе платформы, ранее стоявший в списке «Позже» (§1), сделан (PR #96).
