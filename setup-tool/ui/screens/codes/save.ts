// Saves what someone says. It goes to the setup at once, which does one after the other: at the machine the next name is typed
// before the last one is in Home Assistant. Until it's known how that went, it is kept here, also for a page that is loaded anew.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { CodesState, Job, State } from '../../../src/web/state.ts'
import { HELP } from '../../help.tsx'
import { send, useSetup, watchServer } from '../../setup.ts'
import { useKept } from './kept.ts'

export const JOBS = [
  'code-answer',
  'code-correct',
  'code-remove',
  'code-add',
  'code-drop',
  'code-place',
  'code-rename',
  'code-check',
  'code-skip',
  'code-undo',
  'code-take-over',
  'code-use-listed',
] as const satisfies Job[]
export type CodeJob = (typeof JOBS)[number]

/** What was typed for it. It goes back into the field with this key if it can't be saved. */
type Typed = { text: string; key?: string; label?: string }
type Waiting = {
  n: number
  job: CodeJob
  input: Record<string, unknown>
  done: string
  typed?: Typed
  at: number
  sent?: true
}

/** What was typed and isn't saved yet, by field. It stays when the machine or the person goes on to something else. */
type Drafts = { of: Record<string, string>; set: (key: string, text: string) => void }

export type Save = {
  /** `done`: what to say when it is saved, or empty if more follows. Returns whether it is saved. */
  save: (job: CodeJob, input: Record<string, unknown>, done: string, typed?: Typed) => Promise<boolean>
  busy: boolean
  /** The latest thing that was saved. */
  done: string
  /** What is wrong with the latest one. */
  problem: string
  drafts: Drafts
}

/** The setup does nothing any more for this long, so it's through with all that it was sent. */
const QUIET = 1500

/** An answer that was on its way when the page went. The setup has it, or refused it with nobody there to be told. */
export const arrived = (codes: CodesState, { input, typed }: Pick<Waiting, 'input' | 'typed'>): boolean =>
  !typed || codes.view.answers.some((a) => a.key === input.key && a.label === typed.label)

export function useSaving(codes: CodesState, first = ''): Save {
  const { id } = codes
  const state = useSetup()
  const now = useRef(state)
  useEffect(() => {
    now.current = state
  })
  const line = useRef<Promise<unknown>>(Promise.resolve())
  /** In the order in which they were sent, which is the order in which the setup does them. */
  const asked = useRef<{ w: Waiting; tell: (saved: boolean) => void }[]>([])
  const [waiting, setWaiting] = useKept<Waiting[]>(id, 'waiting', [])
  const [typed, setTyped] = useKept<Record<string, string>>(id, 'typed', {})
  const [done, setDone] = useState(first)
  const [problem, setProblem] = useState('')
  const set = useCallback((key: string, text: string) => void setTyped((all) => ({ ...all, [key]: text })), [setTyped])

  const drop = (n: number) => setWaiting((all) => all.filter((w) => w.n !== n))
  const lose = ({ n, job, input, typed }: Waiting, why: string) => {
    drop(n)
    if (!typed) return setProblem(why)
    const { key, text } = typed
    // The machine is at something else now, and the next Enter would give it this name.
    if (job === 'code-answer' && input.shown !== now.current.codes?.view.at)
      return setProblem(`“${text}” isn’t saved. ${why}`)
    // Something else may have been typed since.
    const back = !!key && setTyped((all) => (all[key] ? all : { ...all, [key]: text }))[key] === text
    setProblem(back || !why ? why : `“${text}” isn’t saved. ${why}`)
  }
  const finish = (w: Waiting, error: State['error']) => {
    const mine = asked.current.find((a) => a.w === w)
    asked.current = asked.current.filter((a) => a !== mine)
    if (error) {
      // Something that has its own explanation, with what to do about it, is shown with that.
      lose(w, HELP[error.help] ? '' : error.text)
    } else {
      drop(w.n)
      if (w.done) setDone(w.done)
    }
    mine?.tell(!error)
  }
  const queue = (w: Waiting) =>
    new Promise<boolean>((tell) => {
      asked.current.push({ w, tell })
      line.current = line.current.then(async () => {
        const said = await send(w.job, w.job === 'code-answer' ? { ...w.input, ago: Date.now() - w.at } : w.input)
        // It may be done by now.
        if (!asked.current.some((a) => a.w === w)) return
        if (said.ok) {
          w.sent = true
          return void setWaiting((all) => all.map((o) => (o.n === w.n ? w : o)))
        }
        asked.current = asked.current.filter((a) => a.w !== w)
        lose(w, said.message)
        tell(false)
      })
    })

  // biome-ignore lint/correctness/useExhaustiveDependencies: as long as the page is open
  useEffect(() => {
    let running: Job | null = now.current.job
    let since = Date.now()
    const known = (w: Waiting, codes: CodesState) =>
      finish(
        w,
        arrived(codes, w) ? null : { job: w.job, text: 'Look at the machine, and save it again.', help: '', at: 0 },
      )
    /** What was sent before the page was loaded. */
    let left = waiting.filter((w) => w.sent)
    const stop = watchServer(({ job, error }) => {
      since = Date.now()
      const [next] = asked.current
      // Anything else is from another window.
      if (running && running !== job && next?.w.job === running) finish(next.w, error?.job === running ? error : null)
      running = job
    })
    const timer = setInterval(() => {
      const { codes, job } = now.current
      if (!codes || job || Date.now() - since < QUIET) return
      for (const w of left) known(w, codes)
      left = []
      // The connection was lost for a moment, so nobody heard that it was done.
      for (const { w } of asked.current) if (w.sent) known(w, codes)
    }, 300)
    for (const w of waiting) if (!w.sent) void queue(w)
    return () => {
      clearInterval(timer)
      stop()
    }
  }, [])

  return {
    save: (job, input, done, typed) => {
      setProblem('')
      const w: Waiting = {
        n: 0,
        at: Date.now(),
        job,
        // The status that the person had in front of them when they pressed Enter. The dial may be somewhere else already.
        input: job === 'code-answer' ? { ...input, shown: now.current.codes?.view.at } : input,
        done,
        ...(typed ? { typed } : {}),
      }
      setWaiting((all) => {
        w.n = (all.at(-1)?.n ?? 0) + 1
        return [...all, w]
      })
      return queue(w)
    },
    busy: waiting.length > 0,
    done,
    problem,
    drafts: { of: typed, set },
  }
}

export const SaveContext = createContext<Save | null>(null)
export function useSave(): Save {
  const save = useContext(SaveContext)
  if (!save) throw new Error('outside of SaveContext')
  return save
}
