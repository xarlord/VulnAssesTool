/**
 * Tests for the OfflineQueue production wiring.
 *
 * These verify the queue is actually connected to the app's two internet-dependent
 * sync operations (NVD delta sync, CISA KEV sync) — the behaviour FR-20 promises and
 * that PROD-2 flagged as built-but-unwired. A handler that is not registered means a
 * queued request is dropped as "no handler", so each test would go red if the
 * registration were removed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { OfflineQueue } from './OfflineQueue'
import { registerOfflineQueueHandlers, queueNvdSyncIfOffline, queueKevSyncIfOffline } from './offlineQueueHandlers'

const startDeltaSync = vi.fn()
const syncKev = vi.fn()

vi.mock('@/lib/platform', () => ({
  getPlatform: vi.fn(() => ({
    database: { startDeltaSync },
    intelligence: { syncKev },
  })),
}))

describe('registerOfflineQueueHandlers', () => {
  let queue: OfflineQueue

  beforeEach(() => {
    localStorage.clear()
    startDeltaSync.mockReset()
    syncKev.mockReset()
    // A distinct storage key per test so no queued state leaks between tests.
    queue = new OfflineQueue({ storageKey: `test-queue-${Math.random()}` })
    registerOfflineQueueHandlers(queue)
  })

  afterEach(() => {
    queue.destroy()
  })

  it('routes a queued nvd-sync request to a real delta sync, forwarding force', async () => {
    startDeltaSync.mockResolvedValue({ success: true })

    // Online: enqueue processes immediately through the registered handler and,
    // on success, does not persist the request (returns null).
    const id = await queue.enqueue('nvd-sync', { force: true })

    expect(startDeltaSync).toHaveBeenCalledWith(true)
    expect(id).toBeNull()
  })

  it('routes a queued kev-sync request to a real KEV sync', async () => {
    syncKev.mockResolvedValue({ success: true, result: { added: 1, removed: 0, total: 1 } })

    const id = await queue.enqueue('custom', {}, { metadata: { operation: 'kev-sync' } })

    expect(syncKev).toHaveBeenCalledTimes(1)
    expect(id).toBeNull()
  })

  it('keeps a failed sync queued for retry rather than discarding it', async () => {
    startDeltaSync.mockResolvedValue({ success: false, error: 'network down' })

    const id = await queue.enqueue('nvd-sync', { force: false })

    // Handler ran but reported failure, so the request stays in the queue (has an id).
    expect(startDeltaSync).toHaveBeenCalledWith(false)
    expect(id).not.toBeNull()
    expect(queue.getQueue()).toHaveLength(1)
  })

  it('queues rather than runs a sync requested while offline', async () => {
    queue.setOnlineStatus(false)

    const id = await queue.enqueue('nvd-sync', { force: false })

    expect(startDeltaSync).not.toHaveBeenCalled()
    expect(id).not.toBeNull()
    expect(queue.getQueue()).toHaveLength(1)
  })
})

describe('queueNvdSyncIfOffline / queueKevSyncIfOffline', () => {
  let queue: OfflineQueue

  beforeEach(() => {
    localStorage.clear()
    queue = new OfflineQueue({ storageKey: `test-decide-${Math.random()}` })
  })

  afterEach(() => {
    queue.destroy()
  })

  it('when online, does not queue and tells the caller to run the sync now', () => {
    queue.setOnlineStatus(true)

    expect(queueNvdSyncIfOffline(queue, false)).toBe(false)
    expect(queueKevSyncIfOffline(queue)).toBe(false)
    expect(queue.getQueue()).toHaveLength(0)
  })

  it('when offline, queues an nvd-sync carrying the force flag and reports it queued', () => {
    queue.setOnlineStatus(false)

    expect(queueNvdSyncIfOffline(queue, true)).toBe(true)

    const queued = queue.getQueue()
    expect(queued).toHaveLength(1)
    expect(queued[0].type).toBe('nvd-sync')
    expect(queued[0].payload).toEqual({ force: true })
  })

  it('when offline, queues a kev-sync tagged as the KEV operation', () => {
    queue.setOnlineStatus(false)

    expect(queueKevSyncIfOffline(queue)).toBe(true)

    const queued = queue.getQueue()
    expect(queued).toHaveLength(1)
    expect(queued[0].type).toBe('custom')
    expect(queued[0].metadata?.operation).toBe('kev-sync')
  })
})
