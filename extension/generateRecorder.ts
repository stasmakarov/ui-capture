import { recorderScript } from '../tools/capture/interactive.ts'

/** Скрипт записи для вкладки: те же клики и маскировка пароля, события уходят в расширение. */
export function extensionRecorderScript(): string {
  const needle = `    window.__trainerQueue.push(payload);
    const report = window.__trainerReport;
    if (typeof report === 'function') void report(payload);`
  if (!recorderScript.includes(needle)) {
    throw new Error('Не удалось встроить отправку событий записи в расширение')
  }
  return recorderScript.replace(
    needle,
    `    window.__trainerQueue.push(payload);
    try {
      chrome.runtime.sendMessage({ type: 'trainer-event', payload });
    } catch {
      /* страница могла закрыться */
    }`,
  )
}
