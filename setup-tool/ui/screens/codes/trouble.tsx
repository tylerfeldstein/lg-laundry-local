// Why what is on the page isn't in Home Assistant, and where there is something to decide, the button for it.
import type { CodesState } from '../../../src/web/state.ts'
import { Button, Notice } from '../../components/basics.tsx'
import { type CodeJob, useSave } from './save.ts'

type Kind = NonNullable<CodesState['trouble']>['kind']
const KINDS: Record<Kind, { title: string; first?: true; button?: { job: CodeJob; name: string; done: string } }> = {
  offline: { title: 'Home Assistant doesn’t have all of this yet' },
  refused: { title: 'Home Assistant doesn’t have all of this yet' },
  disk: { title: 'It can’t be kept on this computer' },
  old: { title: 'LG Laundry has to be updated first', first: true },
  'app-old': { title: 'This setup app has to be updated first', first: true },
  file: {
    title: 'Home Assistant can’t use the model file that you have there',
    first: true,
    button: {
      job: 'code-take-over',
      name: 'Replace that file',
      done: 'What you enter here takes the place of the file in Home Assistant.',
    },
  },
  gone: {
    title: 'Your model file is gone from Home Assistant',
    first: true,
    button: {
      job: 'code-take-over',
      name: 'Put it back',
      done: 'What is on this page goes to Home Assistant again.',
    },
  },
  listed: {
    title: 'LG Laundry knows this model now',
    first: true,
    button: {
      job: 'code-use-listed',
      name: 'Use the new file',
      done: 'This machine is read with the new file, and with the names that you gave.',
    },
  },
}

/** `first`: only what concerns the whole page, which is above everything else. Otherwise only the rest. */
export function Trouble({ codes: { trouble }, first = false }: { codes: CodesState; first?: boolean }) {
  const { save, busy } = useSave()
  if (!trouble) return null
  const { title, button, first: above = false } = KINDS[trouble.kind]
  if (above !== first) return null
  return (
    <Notice tone={['offline', 'listed'].includes(trouble.kind) ? 'note' : 'bad'} title={title}>
      <p className="max-w-text">{trouble.text}</p>
      {button && (
        <div>
          <Button disabled={busy} onClick={() => save(button.job, {}, button.done)}>
            {button.name}
          </Button>
        </div>
      )}
    </Notice>
  )
}
