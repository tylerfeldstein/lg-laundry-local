import type { State } from '../src/web/state.ts'

export const STEPS = ['home', 'integration', 'connection', 'dns', 'machines', 'finish'] as const
export type Step = (typeof STEPS)[number]
export type Page = Step | 'guide'

export const NAMES: Record<Page, string> = {
  home: 'Home Assistant',
  integration: 'Integration',
  connection: 'Connection',
  dns: 'DNS',
  machines: 'Machines',
  finish: 'Finish',
  guide: 'Guide',
}

export function isDone(step: Step, s: State): boolean {
  switch (step) {
    case 'home':
      return !!s.home?.admin
    case 'integration':
      return s.home?.integration === 'on'
    case 'connection':
      return s.connection.ok
    case 'dns':
      return s.checked
    case 'machines':
      return s.machines.length > 0
    case 'finish':
      return s.finished
  }
}

/** The first step that isn't done. All after it wait for it, but one that was reached can always be opened again. */
export const current = (s: State): Step => STEPS.find((step) => !isDone(step, s)) ?? 'finish'
export const isOpen = (step: Step, s: State) => STEPS.indexOf(step) <= STEPS.indexOf(current(s))
