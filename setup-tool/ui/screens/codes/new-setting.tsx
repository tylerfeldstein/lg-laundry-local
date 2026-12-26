// A setting that the page doesn't have: its name, and what kind it is, unless the integration knows it.
import { useEffect, useState } from 'react'
import type { View, What } from '../../../src/decoding/types.ts'
import { Button, Choices, Form } from '../../components/basics.tsx'
import { NameField } from '../../components/name-field.tsx'
import type { Doing } from './now.ts'
import { Big, useFocused } from './panel.tsx'
import { useSave } from './save.ts'
import { KNOWN, knownSetting, plain, suggest } from './words.ts'

const KINDS: { key: What; name: string; about: string }[] = [
  {
    key: 'choice',
    name: 'It has several choices',
    about: 'Each has a name on the machine, such as Low, Medium, and High.',
  },
  { key: 'switch', name: 'It’s either on or off', about: 'Such as a button with a light, or a child lock.' },
  { key: 'number', name: 'It’s a number', about: 'Such as how many extra rinses there are.' },
  { key: 'time', name: 'It’s a time', about: 'Such as a delayed start, which the display shows in hours and minutes.' },
]

const NEW = 'new setting'

export function NewSetting({ view, go }: { view: View; go: (doing: Doing) => void }) {
  const { save, drafts } = useSave()
  const text = drafts.of[NEW] ?? ''
  const onText = (typed: string) => drafts.set(NEW, typed)
  const [what, setWhat] = useState<What | null>(null)
  const [problem, setProblem] = useState('')
  const [open, setOpen] = useState(false)
  const [missed, setMissed] = useState(false)
  const field = useFocused<HTMLInputElement>()
  const known = knownSetting(text)
  const here = view.settings.find((s) => plain(s.title) === plain(text) && plain(text))
  const [sent, setSent] = useState(false)
  useEffect(() => {
    if (!sent || !here) return
    onText('')
    go({ do: 'name', key: here.key })
  })
  const add = async () => {
    const name = text.trim()
    if (here) {
      onText('')
      return go({ do: 'name', key: here.key })
    }
    if (!name) {
      field.current?.focus()
      return setProblem('Enter the name of the setting.')
    }
    const kind = known?.what ?? what
    // The question about its kind comes when it's clear that nobody has asked it yet.
    if (!kind) {
      setMissed(open)
      return setOpen(true)
    }
    setSent(await save('code-add', { name: known?.name ?? name, what: kind }, `${known?.name ?? name} is on the page.`))
  }
  return (
    <div className="grid gap-5">
      <Big title="Something new">What did you press or change?</Big>
      <Form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <NameField
          ref={field}
          label="Name of the setting"
          hint={
            known && !here
              ? 'LG Laundry knows this setting, so there is nothing else to choose.'
              : here
                ? 'This one is on the page already.'
                : 'As it’s written on the machine, such as Water Level.'
          }
          error={problem || undefined}
          value={text}
          find={(typed) => suggest(typed, [...KNOWN.map((k) => k.name), ...view.settings.map((s) => s.title)])}
          onType={(typed) => {
            setProblem('')
            onText(typed)
          }}
          onPick={onText}
        />
        {!known && !here && open && (
          <>
            <Choices label="What is it like?" value={what} options={KINDS} onPick={setWhat} />
            {missed && !what && (
              <p role="alert" className="text-small text-bad">
                Choose what it’s like, so that this page knows what to look for.
              </p>
            )}
          </>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button kind="main" type="submit">
            {here ? 'Go to it' : 'Continue'}
          </Button>
          <Button kind="quiet" onClick={() => go({ do: 'name', key: 'course' })}>
            Cancel
          </Button>
        </div>
      </Form>
    </div>
  )
}
