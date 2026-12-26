// Where in the machine's status a setting is, for those who want to say it themselves.
import { useState } from 'react'
import type { FieldFile } from '../../../src/decoding/models.ts'
import type { SettingView, View, What } from '../../../src/decoding/types.ts'
import { Button, Choices, SelectField } from '../../components/basics.tsx'
import { useSave } from './save.ts'
import { titleOf } from './words.ts'

const BITS = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80]
const hex = (code: number) => `0x${code.toString(16).toUpperCase().padStart(2, '0')}`

/** In words: what of which byte. */
export function placeOf(f: FieldFile): string {
  const mask = Number(f.bit ?? f.mask ?? 0xff)
  const bits = BITS.flatMap((b, i) => (mask & b ? [i + 1] : []))
  if (['h:m', 'be16', 'le16'].includes(f.as ?? '')) return `Bytes ${f.at} and ${f.at + 1}`
  if (mask === 0xff) return `Byte ${f.at}`
  return bits.length === 1 ? `Byte ${f.at}, bit ${bits[0]}` : `Byte ${f.at}, bits ${bits[0]} to ${bits.at(-1)}`
}

const PARTS = (what: What): [string, string, Partial<FieldFile>][] =>
  what === 'switch'
    ? [
        ...BITS.map((b, i): [string, string, Partial<FieldFile>] => [`bit ${i}`, `Bit ${i + 1}`, { bit: hex(b) }]),
        ...BITS.map((b, i): [string, string, Partial<FieldFile>] => [
          `not ${i}`,
          `Bit ${i + 1}, which is 0 when it’s on`,
          { bit: hex(b), inverted: true },
        ]),
      ]
    : what === 'time'
      ? [
          ['h:m', 'Hours, and minutes in the next byte', { as: 'h:m' }],
          ['be16', 'Minutes in two bytes, the large one first', { as: 'be16' }],
          ['le16', 'Minutes in two bytes, the small one first', { as: 'le16' }],
          ['one', 'Minutes in this byte alone', {}],
        ]
      : [
          ['whole', 'All of it', {}],
          ['low', 'The second digit of its code', { mask: '0x0F' }],
          ['high', 'The first digit of its code', { mask: '0xF0' }],
        ]

export function Place({ setting: s, view }: { setting: SettingView; view: View }) {
  const { save } = useSave()
  const [picked, setPicked] = useState<string | null>(null)
  const [at, setAt] = useState<string | null>(null)
  const [part, setPart] = useState<string | null>(null)
  const parts = PARTS(s.what)
  const own = parts.find(([key]) => key === part)?.[2]
  const other = picked === null ? undefined : s.others[Number(picked)]?.field
  const chosen: FieldFile | undefined = other ?? (at !== null && own ? { at: Number(at), ...own } : undefined)
  const where = s.bytes.length > 1 ? `bytes ${s.bytes.join(' and ')}` : `byte ${s.bytes[0]}`
  return (
    <div className="grid gap-4">
      <p>
        The machine sends its status as a row of bytes, which are numbered from 0.{' '}
        {s.bytes.length ? `${s.title} is read from ${where} now.` : `No place is known for ${s.title} yet.`} You only
        need this if the page can’t find the right one.
      </p>
      {s.others.length > 0 && (
        <Choices
          label="Other places that fit"
          value={picked}
          options={s.others.map((o, i) => ({
            key: `${i}`,
            name: placeOf(o.field),
            about: `It fits ${o.fits} of your ${o.fits + o.against.length} answers. Its code is ${view.bytes[o.field.at]?.code ?? 'not known'} now.`,
          }))}
          onPick={(key) => {
            setPicked(key)
            setAt(null)
            setPart(null)
          }}
        />
      )}
      <SelectField
        label={s.others.length ? 'Or any other byte' : 'Byte'}
        value={at}
        options={view.bytes.map((b) => [
          `${b.at}`,
          `Byte ${b.at}, now ${b.code}${b.of.length ? ` (${b.of.map((k) => titleOf(k, view.settings)).join(', ')})` : b.changes ? ', which changes' : ''}`,
        ])}
        onPick={(key) => {
          setAt(key)
          setPicked(null)
          if (parts.length < 5) setPart((now) => now ?? parts[0]?.[0] ?? null)
        }}
      />
      {at !== null && (
        <SelectField
          label={s.what === 'time' ? 'How the time is written' : 'Which part of it'}
          value={part}
          options={parts.map(([key, name]) => [key, name] as const)}
          onPick={setPart}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button
          disabled={!chosen}
          onClick={() =>
            chosen &&
            save(
              'code-place',
              { key: s.key, field: chosen },
              `${s.title} is read from ${placeOf(chosen).toLowerCase()}.`,
            )
          }
        >
          Read it from there
        </Button>
        <Button
          kind="quiet"
          onClick={() => {
            setPicked(null)
            setAt(null)
            setPart(null)
            void save(
              'code-place',
              { key: s.key, field: null },
              `This page looks for the place of ${s.title} itself again.`,
            )
          }}
        >
          Let the page find it
        </Button>
      </div>
    </div>
  )
}

/** Every byte of the status, for the curious, and for a setting that nobody finds. */
export function Bytes({ view }: { view: View }) {
  return (
    <>
      <p>
        The machine sends its status as a row of numbers. Those without a meaning that change while you use the machine
        are worth a look.
      </p>
      <table className="w-full text-left text-small">
        <thead>
          <tr className="border-b border-line">
            {['Byte', 'Now', 'Meaning'].map((h) => (
              <th key={h} scope="col" className="py-2 pr-4 font-strong last:pr-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {view.bytes.map((b) => (
            <tr key={b.at}>
              <td className="py-1.5 pr-4 font-code">{b.at}</td>
              <td className="py-1.5 pr-4 font-code">{b.code}</td>
              <td className="py-1.5">
                {b.of.map((k) => titleOf(k, view.settings)).join(', ') ||
                  (b.changes ? 'Not known, and it changes' : 'Not known')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
