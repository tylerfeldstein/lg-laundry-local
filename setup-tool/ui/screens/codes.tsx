// What a machine reports, code by code: what each one means, names for those that have none, and a file to share them.
import { useState } from 'react'
import translations from '../../../custom_components/lg_laundry/translations/en.json'
import type { Reading, Unnamed } from '../../src/decoding/codes.ts'
import type { CodesState } from '../../src/web/state.ts'
import {
  Actions,
  Button,
  Fields,
  Form,
  Link,
  More,
  Notice,
  Screen,
  Section,
  SelectField,
  Spinner,
  TextField,
} from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { LiveMachine } from '../components/washer.tsx'
import { downloadCodes, useJob, useSetup } from '../setup.ts'
import { Decoding } from './decoding.tsx'

type Words = Record<string, { name: string; state?: Record<string, string> }>
const SENSORS: Words = translations.entity.sensor
export const STATES = Object.entries(SENSORS.status?.state ?? {})
/** What the integration has names for already, to choose from while typing. */
export const wordsFor = (key: string) => Object.values(SENSORS[key]?.state ?? {})
export const ISSUE = 'https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml'

const LEADS: Record<CodesState['known'], (c: CodesState) => string> = {
  listed: (c) =>
    `LG Laundry knows this model, ${c.model}. Turn the dial or press a button on the machine, and compare this page with its display.`,
  similar: (c) =>
    `LG Laundry doesn’t know this model, ${c.model}, so it reads it like ${c.like}. Some values may be wrong or missing. Compare this page with the machine’s display.`,
  own: (c) =>
    `LG Laundry reads this model, ${c.model}, with the names you gave its codes. Turn the dial or press a button on the machine, and compare this page with its display.`,
  no: (c) =>
    `LG Laundry can’t read this model, ${c.model}, yet. You can work out its codes here, by changing one thing at a time on the machine.`,
}

export function Codes() {
  const { codes, decoding } = useSetup()
  if (!codes) return null
  return decoding ? <Decoding codes={codes} now={decoding} /> : <Overview codes={codes} />
}

/** Read like a similar model, whose courses and settings may have other codes, so they are left out. */
const isBare = (codes: CodesState) => !codes.readings.some((r) => r.key === 'course')

function Overview({ codes }: { codes: CodesState }) {
  const close = useJob('codes')
  const state = codes.readings.find((r) => r.key === 'state')
  const readable = codes.known !== 'no' && codes.fits
  const bare = readable && isBare(codes)
  return (
    <Screen title={`What ${codes.name} reports`} lead={LEADS[codes.known](codes)}>
      <LiveMachine
        kind={codes.type}
        waiting={!codes.heard}
        state={STATES.find(([, label]) => label === state?.value)?.[0] ?? null}
        className="h-32 w-auto justify-self-start"
      />
      {!codes.heard ? (
        <p role="status" className="flex items-center gap-3">
          <Spinner />
          Waiting for its first message. Turn the machine on, or press a button on it.
        </p>
      ) : (
        <>
          {/* A course without a name wouldn't be there as long as the courses aren't read. */}
          {readable && (!bare || codes.unnamed.length > 0) && <Unknown codes={codes} />}
          {readable && <Readings codes={codes} />}
          <Missing codes={codes} readable={readable} />
          <Share codes={codes} />
        </>
      )}
      <Actions main>
        <Button busy={close.busy} disabled={close.blocked} onClick={() => close.start({ id: '' })}>
          Back to my machines
        </Button>
      </Actions>
      <Failure of={['codes']} problem={close.problem} />
    </Screen>
  )
}

const at = (time: string) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

function Unknown({ codes }: { codes: CodesState }) {
  const [naming, setNaming] = useState<string | null>(null)
  if (!codes.unnamed.length)
    return (
      <Section title="Codes without a name">
        <p className="max-w-text">
          There are none so far. If the machine reports one that LG Laundry doesn’t know, it appears here and you can
          name it. Try every course and every button that you use.
        </p>
      </Section>
    )
  return (
    <Section title="Codes without a name">
      <p className="max-w-text">
        The machine reported {codes.unnamed.length > 1 ? 'these codes' : 'this code'}, and LG Laundry doesn’t know what{' '}
        {codes.unnamed.length > 1 ? 'they mean' : 'it means'}. You can tell it what the machine’s display showed.
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {codes.unnamed.map((u) => {
          const id = `${u.key} ${u.code}`
          return (
            <li key={id} className="grid gap-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-5">
                <p>
                  <span className="font-strong">{u.title}</span> <span className="font-code">{u.code}</span>
                  <span className="block text-small text-ink-soft">
                    {u.now ? 'The machine reports it right now' : `Last reported at ${at(u.time)}`}
                  </span>
                </p>
                {naming !== id && (
                  <Button aria-label={`Name ${u.title} ${u.code}`} onClick={() => setNaming(id)}>
                    Name it
                  </Button>
                )}
              </div>
              {naming === id && <Name of={u} onDone={() => setNaming(null)} />}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

function Name({
  of,
  onDone,
}: {
  of: Pick<Unnamed, 'key' | 'title' | 'code'> & Partial<Pick<Reading, 'numbers'>>
  onDone: () => void
}) {
  const save = useJob('name-code')
  const [name, setName] = useState('')
  const [state, setState] = useState<string | null>(null)
  return (
    <Form
      onSubmit={async (e) => {
        e.preventDefault()
        const said = await save.start({ key: of.key, code: of.code, name: state ?? name })
        if (said.ok) onDone()
      }}
    >
      <Fields>
        {of.key === 'state' ? (
          <SelectField
            label={`What is the machine doing at ${of.code}?`}
            value={state}
            onPick={setState}
            options={STATES}
          />
        ) : (
          <TextField
            label={`${of.title} at ${of.code}`}
            hint={
              of.numbers
                ? 'Enter the number on the machine’s display.'
                : 'Enter it as the machine’s panel shows it. If LG Laundry has that name already, you can pick it.'
            }
            required
            maxLength={40}
            words={wordsFor(of.key)}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Fields>
      <Actions>
        <Button kind="main" type="submit" busy={save.busy} disabled={save.blocked}>
          Save the name
        </Button>
        <Button kind="quiet" onClick={onDone}>
          Cancel
        </Button>
      </Actions>
      <Failure of={['name-code']} problem={save.problem} />
    </Form>
  )
}

function Readings({ codes }: { codes: CodesState }) {
  const [changing, setChanging] = useState<Reading | null>(null)
  const isSwitch = (r: Reading) => ['On', 'Off'].includes(r.value) && !r.code
  const switches = codes.readings.filter(isSwitch)
  const settings = codes.readings.filter((r) => !isSwitch(r))
  return (
    <Section title="What it reports now">
      <p className="max-w-text">
        These values change as you use the machine. If one doesn’t match its display, you can give the code another
        name.
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {settings.map((r) => (
          <li key={r.key} className="grid gap-4 py-1.5">
            <div className="flex min-h-11 items-center gap-4">
              <span className="w-24 shrink-0 text-ink-soft sm:w-40">{r.title}</span>
              <span className="min-w-0 flex-1 break-words">
                {r.value || 'No name yet'}
                {r.code && <span className="block font-code text-small text-ink-soft">{r.code}</span>}
              </span>
              {r.code && r.value && changing?.key !== r.key && (
                <Button kind="quiet" aria-label={`Rename ${r.title} ${r.code}`} onClick={() => setChanging(r)}>
                  Rename
                </Button>
              )}
            </div>
            {/* The code of when it was opened: the machine may have gone on. */}
            {changing?.key === r.key && (
              <div className="pb-4">
                <Name of={changing} onDone={() => setChanging(null)} />
              </div>
            )}
          </li>
        ))}
      </ul>
      {switches.length > 0 && (
        <ul className="grid gap-x-12 sm:grid-cols-2">
          {switches.map((r) => (
            <li key={r.key} className="flex items-center justify-between gap-4 border-b border-line py-1.5">
              <span className="min-w-0 break-words text-ink-soft">{r.title}</span>
              <span className={r.value === 'On' ? 'font-strong' : undefined}>{r.value}</span>
            </li>
          ))}
        </ul>
      )}
      <More title="Every byte of its status">
        <p>
          The machine sends its status as a row of numbers. LG Laundry doesn’t read the ones without a meaning here.
          Those that change while you use the machine are worth a look.
        </p>
        <table className="w-full text-left text-small">
          <thead>
            <tr className="border-b border-line">
              <th className="py-2 pr-4 font-strong">Byte</th>
              <th className="py-2 pr-4 font-strong">Now</th>
              <th className="py-2 font-strong">Meaning</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {codes.bytes.map((b) => (
              <tr key={b.at}>
                <td className="py-1.5 pr-4 font-code">{b.at}</td>
                <td className="py-1.5 pr-4 font-code">{b.code}</td>
                <td className="py-1.5">{b.of || (b.changes ? 'Not known, and it changes' : 'Not known')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </More>
    </Section>
  )
}

function Missing({ codes, readable }: { codes: CodesState; readable: boolean }) {
  const decode = useJob('decode')
  const all = (again: boolean) => decode.start({ what: 'all', again })
  const bare = readable && isBare(codes)
  const everything = (
    <Actions>
      {codes.resumable && (
        <Button kind={readable ? 'plain' : 'main'} disabled={decode.blocked} onClick={() => all(true)}>
          Go on where you stopped
        </Button>
      )}
      <Button
        kind={readable || codes.resumable ? 'plain' : 'main'}
        disabled={decode.blocked}
        onClick={() => all(false)}
      >
        {codes.resumable ? 'Start over' : 'Work out all of its codes'}
      </Button>
    </Actions>
  )
  if (bare)
    return (
      <Section title="Add its courses and settings">
        <p className="max-w-text">
          LG Laundry reads only the status and the times of this machine. Its courses and settings may have other codes
          than those of the similar model. This page tells you what to press, and asks what the machine’s display shows.
          It takes about half an hour, without running a cycle, and you can stop at any time and go on later.
        </p>
        <p className="max-w-text">It only reads, so you press everything on the machine yourself.</p>
        <Actions>
          {codes.resumable && (
            <Button kind="main" disabled={decode.blocked} onClick={() => decode.start({ what: 'panel', again: true })}>
              Go on where you stopped
            </Button>
          )}
          <Button
            kind={codes.resumable ? 'plain' : 'main'}
            disabled={decode.blocked}
            onClick={() => decode.start({ what: 'panel', again: false })}
          >
            {codes.resumable ? 'Start over' : 'Add them'}
          </Button>
        </Actions>
        <div className="border-t border-line">
          <More title="The status or the times are wrong">
            <p>
              Then this model uses other codes than LG Laundry expects, and you can work out all of them from the start.
              That needs one empty cycle at the end.
            </p>
            <Actions>
              <Button disabled={decode.blocked} onClick={() => all(false)}>
                Work out all of its codes
              </Button>
            </Actions>
          </More>
        </div>
        <Failure of={['decode']} problem={decode.problem} />
      </Section>
    )
  return (
    <Section title={readable ? 'If something is missing' : 'Work out its codes'}>
      {readable ? (
        <>
          <p className="max-w-text">
            Does the machine have a button or a setting that isn’t in the list above? This page tells you what to press,
            and finds it in what the machine reports. It takes a few minutes for each.
          </p>
          <Actions>
            <Button disabled={decode.blocked} onClick={() => decode.start({ what: 'more' })}>
              Find a missing setting
            </Button>
          </Actions>
          <div className="border-t border-line">
            <More title="Most values are wrong">
              <p>
                Then this model uses other codes than LG Laundry expects, and you can work out all of them from the
                start. That takes about half an hour, and one empty cycle at the end.
              </p>
              {everything}
            </More>
          </div>
        </>
      ) : (
        <>
          <p className="max-w-text">
            This page tells you what to press, and asks what the machine’s display shows. You go through the courses and
            the settings once, and then run one empty cycle. The first part takes about half an hour, and you can stop
            at any time and go on later.
          </p>
          <p className="max-w-text">It only reads. You start and stop the machine yourself.</p>
          {everything}
        </>
      )}
      <Failure of={['decode']} problem={decode.problem} />
    </Section>
  )
}

function Share({ codes }: { codes: CodesState }) {
  const forget = useJob('forget-codes')
  const [sure, setSure] = useState(false)
  const [problem, setProblem] = useState('')
  return (
    <Section title="Share what you found">
      <p className="max-w-text">
        With your file, these codes can go into LG Laundry, so that it knows them for everyone with this model. Save the
        file, open an issue on GitHub, and drag the file into it. You need a GitHub account.
      </p>
      <p className="max-w-text text-small text-ink-soft">
        The file has the model, the names you gave its codes, and the last status messages of the machine with their
        times. It doesn’t have the machine’s id or its name in Home Assistant, any address, or the name of your Wi-Fi.
      </p>
      <Actions>
        <Button onClick={async () => setProblem(await downloadCodes())}>Save the file</Button>
        <Link
          button="plain"
          href={`${ISSUE}&title=${encodeURIComponent(`Model: ${codes.model}`)}&thinq=${encodeURIComponent(codes.model)}`}
        >
          Open an issue on GitHub
        </Link>
      </Actions>
      {problem && <Notice tone="bad" title={problem} />}
      {codes.known === 'own' &&
        (sure ? (
          <Actions note="LG Laundry then reads the machine as it did before, and the names you gave its codes are deleted.">
            <Button
              busy={forget.busy}
              onClick={async () => {
                await forget.start()
                setSure(false)
              }}
            >
              Delete my names
            </Button>
            <Button kind="quiet" onClick={() => setSure(false)}>
              Keep them
            </Button>
          </Actions>
        ) : (
          <Actions>
            <Button kind="quiet" onClick={() => setSure(true)}>
              Undo all of my names
            </Button>
          </Actions>
        ))}
      <Failure of={['forget-codes']} problem={forget.problem} />
    </Section>
  )
}
