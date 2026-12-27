# Портал студента

React SPA: вход через OAuth2 Authorization Code + PKCE, «Мои курсы», прохождение в режимах Покажи / Попробуй / Проверь и отправка попыток. Плеер берётся из `@uitrainer/player` (`LessonPlayer` + `HttpSource` + `AttemptReporter`), данные — с платформы `/api/v1/**`.

## Запуск

Платформа должна слушать API (по умолчанию портал ходит на `http://127.0.0.1:8080`). Redirect URI портала — `http://127.0.0.1:5174/callback`.

```bash
# из корня репозитория
npm run dev:portal
```

Откроется `http://127.0.0.1:5174/`. Другой адрес API:

```bash
VITE_API_BASE_URL=http://127.0.0.1:8090 npm run dev:portal
```

Пустое `VITE_API_BASE_URL` означает тот же origin, что и страница портала (удобно за nginx).

Сборка: `npm run build:portal`.

E2E без живого бэкенда (Playwright перехватывает OAuth2 и `/api/v1/**`):

```bash
npm run test:portal:e2e
```
