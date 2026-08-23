/**
 * OfflineQueue production wiring.
 *
 * Connects the OfflineQueue to the app's two internet-dependent operations so they
 * work offline (FR-20): syncing the NVD database (delta sync) and the CISA KEV catalog.
 * When either is requested while offline it is queued and replayed on reconnect; the
 * OfflineIndicator / useSyncNotifications surfaces the queued count and the sync result.
 *
 * `registerOfflineQueueHandlers` must be called once, after the platform is initialised,
 * so the queued requests have a handler to run against on reconnect.
 *
 * @module offlineQueueHandlers
 */

import { getPlatform } from '@/lib/platform'
import type { OfflineQueue, QueuedRequest, RequestResult } from './OfflineQueue'

/** Marks a `custom` queued request as the KEV sync, since RequestType has no dedicated slot. */
export const KEV_SYNC_OPERATION = 'kev-sync'

function readForce(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && (payload as { force?: unknown }).force === true
}

function isKevSync(request: QueuedRequest): boolean {
  return request.metadata?.operation === KEV_SYNC_OPERATION
}

/**
 * If offline, queue an NVD delta sync to replay on reconnect and return true;
 * if online, queue nothing and return false so the caller runs the sync now.
 */
export function queueNvdSyncIfOffline(queue: OfflineQueue, force: boolean): boolean {
  if (queue.getIsOnline()) return false
  void queue.enqueue('nvd-sync', { force })
  return true
}

/** KEV counterpart of {@link queueNvdSyncIfOffline}. */
export function queueKevSyncIfOffline(queue: OfflineQueue): boolean {
  if (queue.getIsOnline()) return false
  void queue.enqueue('custom', {}, { metadata: { operation: KEV_SYNC_OPERATION } })
  return true
}

/**
 * Register the handlers that replay queued sync requests. Idempotent per queue —
 * registering the same type twice just overwrites the handler.
 */
export function registerOfflineQueueHandlers(queue: OfflineQueue): void {
  queue.registerHandler('nvd-sync', async (request: QueuedRequest): Promise<RequestResult> => {
    const result = await getPlatform().database.startDeltaSync(readForce(request.payload))
    return {
      requestId: request.id,
      success: result.success,
      error: result.success ? undefined : result.errors?.join(', ') || 'Delta sync failed',
      // A failed sync is almost always transient (still offline / server busy), so retry it.
      shouldRetry: !result.success,
    }
  })

  queue.registerHandler('custom', async (request: QueuedRequest): Promise<RequestResult> => {
    if (!isKevSync(request)) {
      return { requestId: request.id, success: false, error: 'Unknown custom operation', shouldRetry: false }
    }
    const response = await getPlatform().intelligence.syncKev()
    return {
      requestId: request.id,
      success: response.success,
      error: response.success ? undefined : (response.error ?? 'KEV sync failed'),
      shouldRetry: !response.success,
    }
  })
}
