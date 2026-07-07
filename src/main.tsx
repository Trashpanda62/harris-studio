import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'

// HashRouter (not BrowserRouter) so the app works when hosted on GitHub Pages
// under a subpath (trashpanda62.github.io/harris-studio/) with no server-side
// routing — every route lives after the URL '#', so deep links and refreshes
// never 404. Local dev is unaffected. (The app only truly functions on
// desktop Chrome/Edge, where the File System Access API exists; mobile shows
// the built-in "desktop required" fallback.)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)
