/** Очередь uitrainer://, пришедших до готовности локального HTTP-сервера студии. */
export class PendingLaunchUrls {
  private readonly urls: string[] = []

  enqueue(url: string): void {
    this.urls.push(url)
  }

  get size(): number {
    return this.urls.length
  }

  async flush(handler: (url: string) => Promise<void>): Promise<void> {
    const pending = this.urls.splice(0)
    for (const url of pending) {
      await handler(url)
    }
  }
}