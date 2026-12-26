// Offering what was found to the project: as a pull request that GitHub makes from one file, or in an issue. Nothing is sent
// from here. The file is made and shown first, and everything else happens on GitHub's own pages.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { CodesState } from '../../../src/web/state.ts'
import {
  Button,
  CopyButton,
  Form,
  Link,
  More,
  Notice,
  Section,
  Snippet,
  Steps,
  TextField,
} from '../../components/basics.tsx'
import { saveFile } from '../../setup.ts'
import { stuck } from './now.ts'

const ISSUE = 'https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml'

/** `whole`: the address has the file in it. Otherwise it has to be pasted on GitHub. `unfinished`: it isn't a model file, but
 * what was named and what the machine sent, for an issue. */
export type Shared = {
  name: string
  text: string
  url: string
  whole: boolean
  problems: string[]
  unfinished?: boolean
}
const MISSING = { state: 'what your machine is doing', remaining: 'the time that is left' }

async function make(label: string): Promise<Shared | string> {
  try {
    const reply = await fetch('/api/share', {
      method: 'POST',
      headers: { 'x-key': location.hash.slice(1), 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    })
    const said = (await reply.json()) as Shared & { message?: string }
    return reply.ok ? said : (said.message ?? 'The file couldn’t be made.')
  } catch {
    return 'The setup isn’t running any more.'
  }
}

const names = (n: number) => `${n} ${n === 1 ? 'name or setting' : 'names and settings'}`

export function Share({ codes }: { codes: CodesState }) {
  const { offer, view } = codes
  const [label, setLabel] = useState('')
  const [wrong, setWrong] = useState('')
  const [file, setFile] = useState<Shared | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const result = useRef<HTMLDivElement>(null)
  // What was made before something else was named or checked isn't the latest any more.
  const lost = offer.ready ? [] : stuck(view)
  const now = JSON.stringify([
    label,
    offer,
    view.answers,
    view.settings.map((s) => s.codes.map((c) => [c.value, c.checked])),
  ])
  const [made, setMade] = useState('')
  const old = file !== null && made !== now
  useEffect(() => {
    if (file) result.current?.querySelector('h3')?.focus()
  }, [file])
  const issue = `${ISSUE}&title=${encodeURIComponent(`Model: ${codes.model}`)}&thinq=${encodeURIComponent(codes.model)}${label.trim() ? `&model=${encodeURIComponent(label.trim())}` : ''}`

  return (
    <Section title="Share it with others">
      <p className="max-w-text">
        {lost.length
          ? `This page can’t read how your machine reports ${lost.map((key) => MISSING[key]).join(' and ')}, so there is no finished file yet. You can send what you have to the project, so that someone can add it. Nothing you named has to be entered again. `
          : 'With your file, LG Laundry can read this model for everyone. You don’t need to know anything about code. '}
        You need a GitHub account, which is free.
      </p>
      {offer.missing.length > 0 && !lost.length && (
        <Notice title={offer.ready ? 'This would make the file better' : 'Before you share it'}>
          <ul className="grid list-disc gap-1 pl-5">
            {offer.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Notice>
      )}
      <p className="max-w-text">
        {lost.length
          ? 'The file has what you named, and what the machine sent then.'
          : offer.checked > 0
            ? `The file has ${names(offer.checked)} that you gave or checked, and for each a status that the machine sent.`
            : 'The file has only what you named or checked at the machine, which is nothing yet.'}
        {!lost.length &&
          offer.unchecked > 0 &&
          codes.known !== 'listed' &&
          ` Nobody has checked ${offer.unchecked} more on your machine. The file leaves them out, or says so in its notes. The check round adds them.`}
      </p>
      <p className="max-w-text text-small text-ink-soft">
        It doesn’t have the machine’s id or its name in Home Assistant, any address, or the name of your Wi-Fi.
      </p>
      <Form
        className="grid gap-5"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!label.trim())
            return setWrong('Enter the model from the sticker, so that others with this machine find it.')
          setBusy(true)
          setProblem('')
          const said = await make(label.trim())
          setBusy(false)
          if (typeof said === 'string') return setProblem(said)
          setMade(now)
          setFile(said)
        }}
      >
        <TextField
          label="Model on the sticker"
          hint={`Such as ${codes.type === 'washer' ? 'WM8900HBA' : 'DLEX4200B'}. The sticker is inside the door or on its frame. Leave out the serial number.`}
          {...(wrong ? { error: wrong } : {})}
          maxLength={40}
          autoCapitalize="characters"
          value={label}
          onChange={(e) => {
            setWrong('')
            setLabel(e.target.value)
          }}
        />
        <div>
          <Button type="submit" busy={busy} disabled={!offer.ready && !lost.length}>
            {old ? 'Make the file again' : 'Make the file'}
          </Button>
        </div>
      </Form>
      {problem && <Notice tone="bad" title={problem} />}
      {old && <Notice title="You changed something since the file was made. Make it again before you share it." />}
      {file && !old && (
        <div ref={result} className="grid gap-5">
          <Made file={file} issue={issue} />
        </div>
      )}
      {!offer.ready && !lost.length && (
        <p className="max-w-text text-small">
          If you’re stuck, <Link href={issue}>open an issue on GitHub</Link> and say what your machine shows. Someone
          can help you from there.
        </p>
      )}
    </Section>
  )
}

function Made({ file, issue }: { file: Shared; issue: string }) {
  if (file.problems.length)
    return (
      <Notice tone="bad" title="This has to be changed before you share it">
        <ul className="grid list-disc gap-1 pl-5">
          {file.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </Notice>
    )
  const title = (text: string) => (
    <h3 tabIndex={-1} className="text-lead font-strong outline-none">
      {text}
    </h3>
  )
  const issueSteps = (
    <Steps>
      <Step button={<Button onClick={() => saveFile(file.name, file.text)}>Save the file</Button>}>
        Save the file on this computer.
      </Step>
      <Step
        button={
          <Link button="plain" href={issue}>
            Open an issue on GitHub
          </Link>
        }
      >
        Open a new issue, and sign in if GitHub asks you to. An issue is a message to the project, which everyone can
        read.
      </Step>
      <li>Drag the file into the large field there, and write what you noticed about your machine. Then create it.</li>
    </Steps>
  )
  const contents = (
    <More title="See what is in the file">
      <Snippet long about={file.name} text={file.text} />
    </More>
  )
  if (file.unfinished)
    return (
      <>
        {title('Send the file to the project')}
        {issueSteps}
        <div className="border-t border-line">{contents}</div>
      </>
    )
  const exists = file.url.includes('/edit/')
  return (
    <>
      <div className="grid gap-3">
        {title('Offer the file on GitHub')}
        <p className="max-w-text">
          This is called a pull request: you propose the file, and the person who looks after LG Laundry reads it and
          adds it. Nothing has been sent yet, and nothing you do there can break anything.
        </p>
        <p className="max-w-text">Everyone can see your proposal, the file, and the name of your GitHub account.</p>
      </div>
      <Steps>
        {!file.whole && (
          <Step button={<CopyButton text={file.text}>Copy the file’s text</CopyButton>}>
            Copy the text of the file. You don’t have to read it.
          </Step>
        )}
        <Step
          button={
            <Link button="plain" href={file.url}>
              Open it on GitHub
            </Link>
          }
        >
          Open the page on GitHub, and sign in if it asks you to.
        </Step>
        <li>
          If GitHub says that you need a fork, select <b className="font-strong">Fork this repository</b>. That is a
          copy of the project under your name, which your proposal comes from.
        </li>
        {file.whole ? (
          <li>
            The file is filled in already. Select <b className="font-strong">Commit changes</b>, and then{' '}
            <b className="font-strong">Propose changes</b>. If it’s empty there, copy the text under “See what is in the
            file”, and paste it.
          </li>
        ) : (
          <li>
            {exists
              ? 'LG Laundry has a file for this model already. Select all of its text, and paste yours over it.'
              : 'Paste the text into the large empty field.'}{' '}
            Then select <b className="font-strong">Commit changes</b>, and after that{' '}
            <b className="font-strong">Propose changes</b>.
          </li>
        )}
        <li>
          Select <b className="font-strong">Create pull request</b>, and the same button once more on the next page. You
          can write there what you noticed about your machine.
        </li>
      </Steps>
      <div className="border-t border-line">
        {contents}
        <More title="Send it in an issue instead">
          <p>Someone else makes the pull request from it then.</p>
          {issueSteps}
        </More>
      </div>
    </>
  )
}

const Step = ({ button, children }: { button: ReactNode; children: ReactNode }) => (
  <li>
    <p>{children}</p>
    <div className="pt-2 pb-3">{button}</div>
  </li>
)
