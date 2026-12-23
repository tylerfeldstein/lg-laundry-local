// The page's connection to the server on this computer: its state, and the jobs it can start.
import { createContext, useContext, useEffect, useState } from 'react'
import type { Job, State } from '../src/web/state.ts'

const key = location.hash.slice(1)

export type Answer = { ok: boolean; message: string; go?: string }

export async function send(
  name: Job | 'cancel' | 'quit' | 'answer',
  input: Record<string, unknown> = {},
): Promise<Answer> {
  try {
    const reply = await fetch(`/api/${name}`, {
      method: 'POST',
      headers: { 'x-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
    const said = (await reply.json().catch(() => ({}))) as { message?: string; go?: string }
    return { ok: reply.ok, message: said.message ?? '', ...(said.go ? { go: said.go } : {}) }
  } catch {
    return { ok: false, message: 'The setup isn’t running any more.' }
  }
}

const save = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text]))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  URL.revokeObjectURL(url)
}

/** Has the browser save what the machine reports, to share it. Returns what went wrong. */
export async function downloadCodes(): Promise<string> {
  try {
    const reply = await fetch('/api/share', { method: 'POST', headers: { 'x-key': key }, body: '{}' })
    const said = (await reply.json()) as { name: string; text: string; message?: string }
    if (!reply.ok) return said.message ?? ''
    save(said.name, said.text)
    return ''
  } catch {
    return 'The setup isn’t running any more.'
  }
}

/** Has the browser save server.crt or server.key. Returns what went wrong. */
export async function download(file: 'server.crt' | 'server.key'): Promise<string> {
  try {
    const reply = await fetch('/api/certificate', { method: 'POST', headers: { 'x-key': key }, body: '{}' })
    const said = (await reply.json()) as { certificate: string; key: string; message?: string }
    if (!reply.ok) return said.message ?? ''
    save(file, file === 'server.crt' ? said.certificate : said.key)
    return ''
  } catch {
    return 'The setup isn’t running any more.'
  }
}

async function log(): Promise<string> {
  const reply = await fetch('/api/log', { headers: { 'x-key': key } })
  return (await reply.json()) as string
}

/** For a button: puts the log on the clipboard. */
export function useCopyLog(): { said: string; copy: () => Promise<void> } {
  const [said, setSaid] = useState('Copy the log')
  const copy = async () => {
    try {
      const text = log()
      // Safari only lets a page write what it promised right at the click.
      if ('ClipboardItem' in window)
        await navigator.clipboard.write([
          new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) }),
        ])
      else await navigator.clipboard.writeText(await text)
      setSaid('Copied')
    } catch {
      setSaid('It couldn’t be copied')
    }
    setTimeout(() => setSaid('Copy the log'), 2500)
  }
  return { said, copy }
}

/** A mistake in the page itself goes to the log too. */
export function reportErrors(): void {
  let left = 20
  const report = (e: unknown) => {
    if (left-- <= 0) return
    const { message = String(e), stack = '' } = (e ?? {}) as Error
    const text = `${message} ${stack.replaceAll(location.origin, '')}`
    void fetch('/api/page-error', {
      method: 'POST',
      headers: { 'x-key': key },
      body: JSON.stringify({ text: text.slice(0, 1500) }),
    }).catch(() => {})
  }
  addEventListener('error', ({ error, message }) => report(error ?? message))
  addEventListener('unhandledrejection', ({ reason }) => report(reason))
}

/** null until the first answer; `lost` when the server is gone. */
export function useServer(): { state: State | null; lost: boolean } {
  const [state, setState] = useState<State | null>(null)
  const [lost, setLost] = useState(false)
  useEffect(() => {
    const events = new EventSource(`/api/state?key=${encodeURIComponent(key)}`)
    events.onmessage = ({ data }) => {
      setLost(false)
      setState(JSON.parse(data) as State)
    }
    events.onerror = () => setLost(true)
    return () => events.close()
  }, [])
  return { state, lost }
}

export const SetupContext = createContext<State | null>(null)
export function useSetup(): State {
  const state = useContext(SetupContext)
  if (!state) throw new Error('outside of SetupContext')
  return state
}

/** Starts a job, and keeps what the server says about wrong input. */
export function useJob(name: Job): {
  busy: boolean
  blocked: boolean
  problem: string
  start: (input?: Record<string, unknown>) => Promise<Answer>
} {
  const { job } = useSetup()
  const [problem, setProblem] = useState('')
  return {
    busy: job === name,
    blocked: job !== null && job !== name,
    problem,
    start: async (input = {}) => {
      setProblem('')
      const answer = await send(name, input)
      if (!answer.ok) setProblem(answer.message)
      return answer
    },
  }
}

/** Starts a job when the screen opens, if it is needed. */
export function useAtOnce(name: Job, needed: boolean, input: Record<string, unknown> = {}): void {
  const { job } = useSetup()
  const [tried, setTried] = useState(false)
  useEffect(() => {
    if (tried || !needed || job) return
    setTried(true)
    void send(name, input)
  })
}

/** How long a machine may take to come online before the page says what to look at. */
export const USUAL = 2 * 60_000

/** Whether something has been waited for longer than usual. */
export function useLate(waiting: boolean, usual = USUAL): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    setLate(false)
    if (!waiting) return
    const timer = setTimeout(() => setLate(true), usual)
    return () => clearTimeout(timer)
  }, [waiting, usual])
  return late
}
