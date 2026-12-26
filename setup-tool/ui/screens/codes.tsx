// What a machine reports, next to the machine: turn the dial, and name what the page shows. The thinking is in
// src/decoding/workbench.ts, and the parts of the page are in codes/.
import { Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodesState } from '../../src/web/state.ts'
import { Actions, Button, More, Notice, Screen, Spinner } from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { LiveMachine } from '../components/washer.tsx'
import { useJob, useLate, useSetup } from '../setup.ts'
import { useNearestFocus } from './codes/focus.ts'
import { forgetKept, useKept } from './codes/kept.ts'
import { NewSetting } from './codes/new-setting.tsx'
import { codeNow, type Doing, first, follow, isNamed, settingOf, still, toCheck, twices } from './codes/now.ts'
import { Also, Checking, Naming, TIME, type Wrong } from './codes/panel.tsx'
import { JOBS, SaveContext, useSave, useSaving } from './codes/save.ts'
import { Misfits, Settings, Slips } from './codes/settings.tsx'
import { Share } from './codes/share.tsx'
import { Tasks } from './codes/tasks.tsx'
import { Trouble } from './codes/trouble.tsx'
import { STATES } from './codes/words.ts'

const KNOWN: Record<CodesState['known'], (c: CodesState) => string> = {
  listed: (c) =>
    `LG Laundry knows this model, ${c.model}. If something here is wrong or has no name, you can put it right.`,
  similar: (c) =>
    `LG Laundry doesn’t know this model, ${c.model}, so it reads it like ${c.like}. What nobody has checked on your machine is marked.`,
  own: (c) => `LG Laundry reads this model, ${c.model}, with what you entered here.`,
  no: (c) =>
    `LG Laundry doesn’t know this model${c.model && `, ${c.model},`} yet. It learns it from what you enter here.`,
}

export function Codes() {
  const { codes } = useSetup()
  return codes && <Rounds key={codes.id} codes={codes} />
}

/** Once everything is deleted, here or in another window, nothing on the page may still be about it. So it begins anew. */
function Rounds({ codes }: { codes: CodesState }) {
  const [first] = useState(codes.round)
  return <Page key={codes.round} codes={codes} deleted={codes.round !== first} />
}

function Page({ codes, deleted }: { codes: CodesState; deleted: boolean }) {
  useState(() => deleted && forgetKept(codes.id))
  const saving = useSaving(codes, deleted ? 'Everything that you entered is deleted.' : '')
  const page = useRef<HTMLDivElement>(null)
  useNearestFocus(page)
  // The button that opened this isn't there any more.
  useEffect(() => {
    scrollTo(0, 0)
    page.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [])
  const close = useJob('codes')
  const late = useLate(!codes.heard, 60_000)
  const leave = () => {
    // What was typed is still there the next time. Where the page was isn't of any use then.
    forgetKept(codes.id, 'doing', 'later', 'wrong')
    void close.start({ id: '' })
  }
  const { view } = codes
  const state = view.settings.find((s) => s.key === 'state')
  const drum = STATES.find(([, label]) => state && (codeNow(state)?.label || state.value) === label)?.[0] ?? null
  const old = codes.trouble?.kind === 'app-old'
  return (
    <SaveContext value={saving}>
      <div ref={page}>
        <Screen
          title={`What ${codes.name} reports`}
          lead={old ? undefined : 'Turn the dial, and compare this page with the machine.'}
        >
          {old ? (
            // This app would ask for everything that LG Laundry knows already, and could only show it wrong.
            <Trouble codes={codes} first />
          ) : codes.heard ? (
            <Bench codes={codes} drum={drum} />
          ) : (
            <>
              <LiveMachine kind={codes.type} waiting state={null} className="h-32 w-auto justify-self-start" />
              <p role="status" className="flex items-center gap-3">
                <Spinner />
                Waiting for its first message. Turn the machine on, or press a button on it.
              </p>
              {late && (
                <Notice title="Nothing has come from the machine for a minute">
                  <p>
                    Go back to your machines, and look whether it’s connected. If it is, turn it off and on again at its
                    own button. Some machines only send something when a course is chosen or a cycle runs.
                  </p>
                </Notice>
              )}
            </>
          )}
          <Actions main>
            <Button busy={close.busy} disabled={saving.busy} onClick={leave}>
              Back to my machines
            </Button>
          </Actions>
          <Failure of={['codes']} problem={close.problem} />
        </Screen>
      </div>
    </SaveContext>
  )
}

function Bench({ codes, drum }: { codes: CodesState; drum: string | null }) {
  const { view } = codes
  const { problem, drafts } = useSave()
  const { id } = codes
  const [asked, setAsked] = useKept<Doing | null>(id, 'doing', null)
  const [later, setLater] = useKept<string[]>(id, 'later', [])
  const [both, setBoth] = useKept<string[]>(id, 'both', [])
  const [wrong, setWrong] = useKept<Wrong>(id, 'wrong', null)
  const [begin] = useState(() => first(view))
  const doing = still(view, asked ?? begin)
  const panel = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  /** Where the focus goes once the panel shows something else. */
  const focus = useRef<'field' | 'title' | null>(null)

  const go = useCallback(
    (to: Doing) => {
      // The field for a new setting takes it itself.
      focus.current =
        to.do === 'add' ? null : matchMedia('(pointer: fine)').matches && to.do === 'name' ? 'field' : 'title'
      setAsked(() => to)
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
      panel.current?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' })
    },
    [setAsked],
  )

  // The machine changed. Someone in the middle of a name stays where they are, and so does what they typed.
  const latest = JSON.stringify(view.changes[0])
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the machine changes
  useEffect(() => {
    const typed = (key: string) => !!drafts.of[key]?.trim()
    const busy = doing.do === 'name' && (typed(doing.key) || (doing.key === 'course' && typed(TIME)))
    const next = follow(view, doing, busy)
    if (next === doing) return
    if (panel.current?.contains(document.activeElement)) focus.current = 'field'
    setAsked(() => next)
  }, [latest])

  // biome-ignore lint/correctness/useExhaustiveDependencies: once the new part is there
  useEffect(() => {
    if (!focus.current) return
    const first = panel.current?.querySelector<HTMLElement>('form input, form select, form button, button')
    const title = panel.current?.querySelector<HTMLElement>('h2')
    ;(focus.current === 'field' ? (field.current ?? first ?? title) : title)?.focus({ preventScroll: true })
    focus.current = null
  }, [asked])

  // At a desk the first name can be typed at once.
  useEffect(() => {
    // Page gives the focus to its title first, for everyone else.
    const timer = setTimeout(() => {
      const now = document.activeElement?.tagName
      if (matchMedia('(pointer: fine)').matches && (now === 'BODY' || now === 'H1'))
        field.current?.focus({ preventScroll: true })
    })
    return () => clearTimeout(timer)
  }, [])

  return (
    // The line with Undo sticks to the edges of the screen as long as any of this is on it, which it can't do in a grid.
    <div className="**:scroll-mt-16 **:scroll-mb-16">
      <div className="grid gap-6">
        {!codes.model && (
          <Notice title="The machine hasn’t said which model it is yet">
            <p>Turn it off and on again at its own button. Until then, nothing can be saved for it.</p>
          </Notice>
        )}
        {!codes.fits && codes.known !== 'no' && (
          <Notice title="The model file doesn’t fit this machine">
            <p>
              The status of this machine has another length than the file says, so Home Assistant doesn’t read it. What
              you enter here goes into a new file that fits.
            </p>
          </Notice>
        )}
        <Trouble codes={codes} first />
        <div className="flex items-start gap-8">
          <div ref={panel} className="grid min-w-0 flex-1 gap-5">
            {doing.do === 'name' ? (
              <>
                <Naming
                  key={doing.key}
                  setting={settingOf(view, doing.key)}
                  both={both}
                  onBoth={(code) => setBoth((all) => [...all, code])}
                  {...{ view, go, field }}
                />
                <Also view={view} about={doing.key} go={go} />
              </>
            ) : doing.do === 'add' ? (
              <NewSetting view={view} go={go} />
            ) : (
              <Checking
                view={view}
                go={go}
                later={later}
                onLater={(code) => setLater((all) => [...all, code])}
                wrong={wrong}
                onWrong={(code) => setWrong(() => code)}
              />
            )}
          </div>
          <div className="hidden shrink-0 sm:block">
            <LiveMachine kind={codes.type} waiting={false} state={drum} className="h-32 w-auto wide:h-48" />
          </div>
        </div>
        <Failure of={[...JOBS]} problem={problem} />
        <Announcer codes={codes} doing={doing} later={later} />
      </div>
      <Saved codes={codes} />
      <div className="mt-8 grid gap-8 wide:gap-10">
        <Trouble codes={codes} />
        <Slips twice={twices(view, doing.do === 'name' ? doing.key : null).rest} view={view} />
        <Misfits view={view} />
        <Tasks
          about={
            codes.fits || codes.known === 'no'
              ? codes.trouble?.kind === 'file'
                ? `LG Laundry reads this model, ${codes.model}, without your own file for now.`
                : KNOWN[codes.known](codes)
              : `LG Laundry has a file for ${codes.model}, but yours reports in another way. It learns that from what you enter here.`
          }
          view={view}
          kind={codes.type}
          doing={doing}
          go={go}
        />
        <Settings view={view} go={go} />
        <Share codes={codes} />
        <Again codes={codes} />
      </div>
    </div>
  )
}

/** What was saved last, with Undo, and whether Home Assistant has it. */
function Saved({ codes }: { codes: CodesState }) {
  const { save, busy, done } = useSave()
  const { view } = codes
  if (!view.canUndo && !done && !busy) return null
  return (
    <div className="sticky top-14 bottom-0 z-1 mt-6 flex min-h-14 items-center gap-4 border-y border-line bg-surface py-1.5 wide:top-16 low:static">
      <p className="min-w-0 flex-1 text-small">
        {done && <span className="line-clamp-4 break-words">{done}</span>}
        {(busy || view.canUndo || view.answers.length > 0) && (
          <span className="block text-ink-soft">
            {busy
              ? 'Saving…'
              : view.needs.length
                ? 'Kept on this computer until it’s enough for Home Assistant.'
                : view.saved
                  ? 'Home Assistant has everything.'
                  : 'Kept on this computer, and not in Home Assistant yet.'}
          </span>
        )}
      </p>
      <Button icon={Undo2} disabled={!view.canUndo} onClick={() => save('code-undo', {}, 'The last change is undone.')}>
        Undo
      </Button>
    </div>
  )
}

/** For screen readers, in one place: what the machine shows for what someone is working on, once it has come to rest. */
function Announcer({ codes, doing, later }: { codes: CodesState; doing: Doing; later: string[] }) {
  const { view } = codes
  const { done } = useSave()
  const [text, setText] = useState('')
  let now = ''
  if (doing.do === 'name') {
    const s = settingOf(view, doing.key)
    // A time counts down by itself, and nobody wants to hear each minute.
    if (s.what !== 'time' && (s.code || s.value))
      now = `${s.title}: ${isNamed(s) ? codeNow(s)?.label || s.value : 'no name yet'}`
  } else if (doing.do === 'check') {
    const next = toCheck(view, later)[0]
    const s = next && codeNow(next.setting)
    if (next) now = `Next is ${next.code.label}.${s?.label ? ` The page says ${s.label}.` : ''}`
  }
  useEffect(() => {
    const timer = setTimeout(() => setText(now), 900)
    return () => clearTimeout(timer)
  }, [now])
  return (
    <div role="status" className="sr-only">
      <p>{done}</p>
      <p>{text}</p>
    </div>
  )
}

function Again({ codes }: { codes: CodesState }) {
  const forget = useJob('forget-codes')
  const { busy } = useSave()
  const [sure, setSure] = useState(false)
  const { view, known } = codes
  if (known !== 'own' && !view.answers.length && !view.canUndo) return null
  return (
    <div className="border-t border-line">
      <More title="Start over">
        <p>
          Everything that you entered for this machine is deleted, here and in Home Assistant, which then reads it as it
          did before. This can’t be undone.
        </p>
        <Actions>
          {sure ? (
            <>
              <Button
                busy={forget.busy}
                disabled={forget.blocked || busy}
                onClick={async () => {
                  await forget.start()
                  setSure(false)
                }}
              >
                Delete all of it
              </Button>
              <Button kind="quiet" onClick={() => setSure(false)}>
                Keep it
              </Button>
            </>
          ) : (
            <Button onClick={() => setSure(true)}>Delete what I entered</Button>
          )}
        </Actions>
        <Failure of={['forget-codes']} problem={forget.problem} />
      </More>
    </div>
  )
}
