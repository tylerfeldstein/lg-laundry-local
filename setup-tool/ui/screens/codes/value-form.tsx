// To say what a code or an answer really is, in place: a list for what the machine does, on or off, or a field.
import { useState } from 'react'
import type { Value, What } from '../../../src/decoding/types.ts'
import { Button, Form, SelectField, TextField } from '../../components/basics.tsx'
import { NameField } from '../../components/name-field.tsx'
import { useFocused } from './panel.tsx'
import { readValue, STATES, suggest, wordsFor } from './words.ts'

export function ValueForm({
  of,
  what,
  label,
  used = [],
  onSave,
  onCancel,
}: {
  of: string
  what: What
  label: string
  /** Names that other codes of the setting have already. */
  used?: string[]
  onSave: (value: Value, label: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState('')
  const [state, setState] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const field = useFocused<HTMLInputElement>()
  const submit = (typed: string) => {
    const value = readValue(of, what, typed)
    if ('problem' in value) return setProblem(value.problem)
    onSave(value.value, value.label)
  }
  const type = (typed: string) => {
    setProblem('')
    setText(typed)
  }
  const cancel = (
    <Button kind="quiet" onClick={onCancel}>
      Cancel
    </Button>
  )
  if (what === 'switch')
    return (
      <div className="grid gap-2">
        <p className="font-strong">{label}</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button onClick={() => onSave(true, 'On')}>It was on</Button>
          <Button onClick={() => onSave(false, 'Off')}>It was off</Button>
          {cancel}
        </div>
      </div>
    )
  return (
    <Form
      className="grid gap-4"
      onKeyDown={(e) => e.key === 'Escape' && !e.defaultPrevented && onCancel()}
      onSubmit={(e) => {
        e.preventDefault()
        submit(what === 'state' ? (state ?? '') : text)
      }}
    >
      {what === 'state' ? (
        <SelectField
          label={label}
          {...(problem ? { error: problem } : {})}
          required={false}
          value={state}
          options={STATES}
          onPick={setState}
        />
      ) : what === 'choice' ? (
        <NameField
          ref={field}
          label={label}
          error={problem || undefined}
          value={text}
          find={(typed) => suggest(typed, [...wordsFor(of), ...used], used)}
          onType={type}
          onPick={submit}
        />
      ) : (
        <TextField
          ref={field}
          label={label}
          hint={what === 'time' ? 'Such as 1:05, or 41 for minutes.' : 'A number, such as 2.'}
          {...(problem ? { error: problem } : {})}
          inputMode={what === 'number' ? 'numeric' : 'text'}
          maxLength={10}
          value={text}
          onChange={(e) => type(e.target.value)}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button type="submit">Save</Button>
        {cancel}
      </div>
    </Form>
  )
}
