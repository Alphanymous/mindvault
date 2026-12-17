/**
 * Ask the browser to keep the vault. Without this, a browser may delete a site's IndexedDB on its own when the
 * device runs low on space, with no warning. The desktop and Android apps keep their data in the app's own storage,
 * which is not cleared that way.
 */

/** app: the desktop/Android app's own storage. kept: the browser promised to keep it. at-risk: it did not. */
export type StorageProtection = 'app' | 'kept' | 'at-risk' | 'unknown'

interface StorageLike {
  persisted?: () => Promise<boolean>
  persist?: () => Promise<boolean>
}

export async function protectStorage(storage: StorageLike | undefined, isApp: boolean, ask = true): Promise<StorageProtection> {
  if (isApp) {
    // Harmless where it does nothing; Electron grants it.
    void storage?.persist?.().catch(() => false)
    return 'app'
  }
  if (!storage?.persisted || !storage.persist) return 'unknown'
  try {
    if (await storage.persisted()) return 'kept'
    if (!ask) return 'at-risk'
    return (await storage.persist()) ? 'kept' : 'at-risk'
  } catch {
    return 'unknown'
  }
}

let last: Promise<StorageProtection> | null = null

function isNativeApp(): boolean {
  const w = window as unknown as { mindvault?: { platform?: string }; Capacitor?: { isNativePlatform?: () => boolean } }
  return w.mindvault?.platform === 'electron' || !!w.Capacitor?.isNativePlatform?.()
}

/** Ask once at start-up; later calls return the same answer unless `again` is set (the Settings button). */
export function storageProtection(again = false): Promise<StorageProtection> {
  if (!last || again) last = protectStorage(navigator.storage, isNativeApp())
  return last
}

export const PROTECTION_TEXT: Record<StorageProtection, string> = {
  app: 'Kept in the app’s own storage on this device.',
  kept: 'This browser has promised to keep your vault, even when the device runs low on space.',
  'at-risk': 'This browser may delete your vault on its own when the device runs low on space. Allow it to keep the data, install Mindvault as an app, or back up often.',
  unknown: 'This browser can’t say whether it will keep your vault. Back up often.',
}
