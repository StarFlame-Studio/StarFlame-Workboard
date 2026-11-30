export type DataMode = 'starflame' | 'local'

export const DATA_MODE_STORAGE_KEY = 'sf.datasource.mode'

let lastKnownMode: DataMode = 'starflame'
const listeners = new Set<(mode: DataMode) => void>()

function notifyModeChange(mode: DataMode): void {
  for (const listener of listeners) listener(mode)
}

/** Independent of Vue and dataSource so transports can check it before app startup. */
export function readDataModePreference(): DataMode {
  try {
    lastKnownMode = localStorage.getItem(DATA_MODE_STORAGE_KEY) === 'local' ? 'local' : 'starflame'
  } catch {
    // Keep the current choice in memory when storage is unavailable.
  }
  return lastKnownMode
}

export function writeDataModePreference(mode: DataMode): void {
  const previous = readDataModePreference()
  lastKnownMode = mode
  try {
    localStorage.setItem(DATA_MODE_STORAGE_KEY, mode)
  } catch {
    // The choice still applies to this document.
  }
  if (previous !== mode) notifyModeChange(mode)
}

export function isManualLocalPreferred(): boolean {
  return readDataModePreference() === 'local'
}

export function onDataModePreferenceChange(listener: (mode: DataMode) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.storageArea === window.localStorage && (event.key === DATA_MODE_STORAGE_KEY || event.key === null)) {
      notifyModeChange(readDataModePreference())
    }
  })
}
