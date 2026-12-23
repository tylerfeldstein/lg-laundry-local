// Light or dark: as the system has it, until the user says otherwise.
export type Theme = 'system' | 'light' | 'dark'
const DARK = matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

// In a cookie, because the setup has another port each time, and with it another storage.
export function theme(): Theme {
  const said = /(?:^|; )theme=(light|dark)/.exec(document.cookie)?.[1]
  return said === 'light' || said === 'dark' ? said : 'system'
}
export const isDark = () => (theme() === 'system' ? DARK.matches : theme() === 'dark')

export function applyTheme(chosen?: Theme): void {
  // biome-ignore lint/suspicious/noDocumentCookie: Safari and Firefox have no other way on every version
  if (chosen) document.cookie = `theme=${chosen}; path=/; max-age=31536000; samesite=strict`
  const now = theme()
  if (now === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = now
  for (const listener of listeners) listener()
}

export function onAppearance(listener: () => void): () => void {
  listeners.add(listener)
  DARK.addEventListener('change', listener)
  return () => {
    listeners.delete(listener)
    DARK.removeEventListener('change', listener)
  }
}
