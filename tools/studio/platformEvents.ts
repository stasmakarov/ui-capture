import type http from 'node:http'

const clients = new Set<http.ServerResponse>()

export function subscribePlatformEvents(response: http.ServerResponse): void {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  response.write(`data: ${JSON.stringify({ type: 'snapshot' })}\n\n`)
  clients.add(response)
  response.on('close', () => {
    clients.delete(response)
  })
}

export function broadcastPlatformLinked(): void {
  const chunk = `data: ${JSON.stringify({ type: 'linked' })}\n\n`
  for (const client of clients) {
    if (!client.writableEnded) client.write(chunk)
  }
}