import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { initPlatform } from '@/lib/platform'
import { getOfflineQueue } from '@/lib/services/OfflineQueue'
import { registerOfflineQueueHandlers } from '@/lib/services/offlineQueueHandlers'
import '@/lib/i18n' // initialize the i18n singleton before any component renders
import './styles/globals.css'
import { App } from './App'

async function bootstrap(): Promise<void> {
  await initPlatform()

  // Connect the offline queue to the sync operations now that the platform exists, so
  // any request queued while offline replays against a real handler on reconnect (FR-20).
  registerOfflineQueueHandlers(getOfflineQueue())

  const rootElement = document.getElementById('root')
  if (!rootElement) throw new Error('Root element not found')

  createRoot(rootElement).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  )
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap app:', err)
})
