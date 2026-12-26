// What the parts of the decoding share: answers someone gave at the machine, what follows from them, and what the page shows.
import type { FieldFile, ModelFile } from './models.ts'

export type Kind = ModelFile['kind']
export type Value = string | number | boolean
/** A status record, and when it came. */
export type Heard = { time: string; rec: number[] }

/** What a setting is like. `time` is in minutes, as the display shows it; `state` is what the machine is doing. */
export type What = 'choice' | 'switch' | 'number' | 'time' | 'state'

/** Someone said what the machine showed while it sent this record. One mistake among them must not spoil the rest. */
export type Answer = { id: number; time: string; key: string; value: Value; rec: number[] }

/** A place in the record that may hold a setting. */
export type Found = {
  field: FieldFile
  /** 0 to 1: how well it explains the answers, compared with chance. */
  score: number
  /** Answers it explains, and the ids of those it doesn't. */
  fits: number
  against: number[]
  /** Values that have the same code here, such as a Downloaded position that is Normal until something is downloaded. */
  shared: Value[][]
}

/** `sure`: one place, clearly ahead. `likely`: ahead, but few answers. `open`: several are as good. `none`: nothing fits. */
export type Certainty = 'sure' | 'likely' | 'open' | 'none'

/** One code of a setting. `checked`: someone saw the page and the machine's display agree, or not. */
export type CodeView = {
  code: string
  value: Value | null
  /** As the page shows it. Empty without a name. */
  label: string
  from: 'model' | 'similar' | 'you'
  checked: 'yes' | 'no' | null
  /** The machine has sent it since the page was opened, and sends it now. */
  seen: boolean
  now: boolean
  /** The answers it comes from, to correct or delete them. */
  answers: number[]
  /** Other names someone gave or confirmed for the same code. The page asks which is right; until then `value` counts. */
  rivals: { value: Value; label: string }[]
}

export type SettingView = {
  key: string
  title: string
  what: What
  /** Now, as the page shows it. `code` is empty for times and switches. */
  value: string
  code: string
  from: 'model' | 'similar' | 'you'
  certainty: Certainty
  /** The bytes of the record it is read from. */
  bytes: number[]
  codes: CodeView[]
  /** Names that two codes got at the machine: a slip, or two codes for one thing. Confirming both codes settles it. */
  twice: { value: Value; label: string; codes: string[] }[]
  /** Other places that explain the answers as well. */
  others: Found[]
}

/** Something on the machine changed. `of`: the settings the byte belongs to; empty if nobody knows yet. */
export type Change = {
  n: number
  time: string
  bytes: { at: number; from: string; to: string; of: string[] }[]
}

export type AnswerView = { id: number; time: string; key: string; title: string; label: string; fits: boolean }

/** What is left to do, in the order that makes sense. `done` and `of` count codes or settings; `of` is null if nobody can know. */
export type Task = {
  id: 'courses' | 'choices' | 'switches' | 'times' | 'states' | 'check'
  done: number
  of: number | null
  state: 'open' | 'done' | 'skipped'
  /** Home Assistant can't read the machine before this is done. */
  needed: boolean
}

export type View = {
  /** When the latest status came. An answer says which status the person had in front of them. */
  at: string
  settings: SettingView[]
  /** The latest first, at most 30. */
  changes: Change[]
  answers: AnswerView[]
  tasks: Task[]
  /** What Home Assistant still needs before it can read the machine at all. */
  needs: ('state' | 'remaining')[]
  /** Home Assistant has what is on the page. */
  saved: boolean
  canUndo: boolean
  bytes: { at: number; code: string; of: string[]; changes: boolean }[]
}

/** Why what is on the page isn't in Home Assistant. `file`: the user's own file there can't be used, and is only replaced once
 * they say so. `gone`: the one that was made here isn't there any more. `listed`: the model is built in now. `app-old`: Home Assistant knows more about the model than this app. */
export type Trouble = {
  kind: 'offline' | 'refused' | 'old' | 'disk' | 'app-old' | 'file' | 'gone' | 'listed'
  text: string
}

/** Kept on this computer, so that nothing is lost when the page is closed. `v` is the version of this format. */
export type Kept = {
  v: 1
  model: string
  kind: Kind
  size: number
  answers: Answer[]
  /** Settings the integration has no name for, by key. */
  added: Record<string, { name: string; what: What }>
  /** Places that were chosen by hand, by key. */
  places: Record<string, FieldFile>
  /** Names that were given to codes directly, by key and code. null takes a name away. */
  names: Record<string, Record<string, Value | null>>
  checks: Record<string, Record<string, boolean>>
  skipped: string[]
}

/** One recorded status and what the machine showed then, in a model file that is offered to the project. */
export type FileSample = { data: string; reads: Record<string, Value> }
