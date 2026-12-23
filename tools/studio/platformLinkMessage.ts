/** Сообщение об ошибке для пользователя после POST /api/platform/link. */
export function platformLinkErrorMessage(status: number, body: { error?: string } | null): string {
  const text = body?.error?.trim()
  if (text) return text
  if (status === 403) return 'Задание пришло не со страницы студии или платформы. Откройте студию снова из кабинета.'
  if (status === 500) return 'Платформа не приняла тикет. Возможно, он уже использован или истёк — запросите новую ссылку в кабинете.'
  return `Не удалось связать студию с платформой (HTTP ${status})`
}