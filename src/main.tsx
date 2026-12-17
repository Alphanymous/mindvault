import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/newsreader'
import '@fontsource-variable/newsreader/wght-italic.css'
import '@fontsource-variable/jetbrains-mono'
import './ui/styles.css'
import './ui/glass.css'
import './ui/graph.css'
import './ui/home.css'
import './ui/daily.css'
import { App } from './ui/App'
import { initStore } from './data/store'
import { registerPeerHost } from './sync/peerHost'
import { setupServiceWorker } from './pwa'
import { watchUncaughtErrors } from './data/errorLog'
import { storageProtection } from './data/persist'

watchUncaughtErrors()
registerPeerHost()
setupServiceWorker()
// Ask the browser not to clear the vault when space runs low (see Settings > Data for the answer).
void storageProtection()
initStore().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
