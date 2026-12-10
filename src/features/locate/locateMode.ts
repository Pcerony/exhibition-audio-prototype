export const LOCATE_MODE_KEY = 'exhibition-locate-mode-v1';
const DISMISSED_KEY = `${LOCATE_MODE_KEY}-dismissed`;
const TTL = 12 * 60 * 60 * 1000;
let sessionDismissed = false;
let memoryExpiry = 0;

export function wasLocateModeDismissed(): boolean {
  try { return sessionDismissed || sessionStorage.getItem(DISMISSED_KEY) === '1'; }
  catch { return sessionDismissed; }
}

export function isLocateModeActive(now = Date.now()): boolean {
  if (wasLocateModeDismissed()) return false;
  let expiry = memoryExpiry;
  try {
    const stored = localStorage.getItem(LOCATE_MODE_KEY);
    if (stored !== null) expiry = Number(stored);
  } catch { /* In-memory fallback. */ }
  return expiry > now && expiry <= now + TTL;
}

export function enableLocateMode(now = Date.now()): void {
  sessionDismissed = false;
  memoryExpiry = now + TTL;
  try { sessionStorage.removeItem(DISMISSED_KEY); } catch { /* Storage can be restricted. */ }
  try { localStorage.setItem(LOCATE_MODE_KEY, String(memoryExpiry)); } catch { /* Storage can be restricted. */ }
}

export function disableLocateMode(): void {
  sessionDismissed = true;
  memoryExpiry = 0;
  try { sessionStorage.setItem(DISMISSED_KEY, '1'); } catch { /* Storage can be restricted. */ }
  try { localStorage.removeItem(LOCATE_MODE_KEY); } catch { /* Storage can be restricted. */ }
}
