# Harris Studio

Local-first photographer session-management + photo-editing cockpit for Harris
Photography. Reads/writes real session folders on disk via the browser's
File System Access API — no server, no upload step.

**Status: S1 — walking skeleton.** Proves the FSAA read/write round-trip
(connect a folder, list sessions, edit two sliders on a photo, reload and see
the edits persist) before any real editing-engine work happens. Full plan:
`wiki/plans/Harris Studio Cockpit Plan.md` in the Obsidian vault.

## Requirements

Chrome or Edge on desktop (File System Access API is not supported
elsewhere — the app detects this and shows a message instead of crashing).

## Develop

```
npm install
npm run dev     # starts Vite dev server, default http://localhost:5173
npm run build   # tsc -b && vite build
npm run test    # vitest run
```

On first load, click **Connect Photos Folder** and grant access to your
`Sessions\` root folder. The granted handle is persisted in IndexedDB so it
survives reload; if Chrome's permission lapses, a **Reconnect** banner
appears (permission re-grants must happen from a user gesture — a button
click — never automatically).

## Architecture

All disk access goes through the `SessionStore` interface
(`src/store/SessionStore.ts`). `LocalFsSessionStore`
(`src/store/LocalFsSessionStore.ts`) is the **only** module allowed to touch
`FileSystemHandle` / IndexedDB directly — UI components call the interface,
never the File System Access API. This is the seam that lets a future
hosted/multi-tenant implementation swap in without touching any UI code.

Each session folder gets one JSON sidecar,
`<SessionFolder>\.cockpit\session.json`, holding photo order and per-photo
edit values. Source JPEGs in `Edits\` are never modified.
