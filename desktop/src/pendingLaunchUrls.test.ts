import { describe, expect, it, vi } from 'vitest'
import { PendingLaunchUrls } from './pendingLaunchUrls.ts'

describe('PendingLaunchUrls', () => {
  it('сохраняет ссылки до готовности студии и отдаёт по порядку', async () => {
    const queue = new PendingLaunchUrls()
    queue.enqueue('uitrainer://new?a=1')
    queue.enqueue('uitrainer://new?a=2')
    expect(queue.size).toBe(2)
    const handled: string[] = []
    const handler = vi.fn(async (url: string) => {
      handled.push(url)
    })
    await queue.flush(handler)
    expect(handler).toHaveBeenCalledTimes(2)
    expect(handled).toEqual(['uitrainer://new?a=1', 'uitrainer://new?a=2'])
    expect(queue.size).toBe(0)
  })
})