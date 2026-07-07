import { LocalFsSessionStore } from './LocalFsSessionStore'
import type { SessionStore } from './SessionStore'

// One shared SessionStore instance for the whole app. Pages import this
// rather than constructing their own — keeps the granted directory handle
// and any in-memory state singular across route navigations.
export const sessionStore: SessionStore = new LocalFsSessionStore()
