// What the page shows. It gets all of it at every change, so the page has no logic about how the setup is going.
import type { Check } from '../check.ts'
import type { Look } from '../decoding/codes.ts'
import type { Step } from '../decoding/guide.ts'
import type { DnsAnswer, DnsRecord, DnsServer } from '../network/dns.ts'
import type { FoundHome } from '../network/mdns.ts'
import type { Network } from '../network/wifi.ts'
import type { Kind, Machine, NewMachine, Overview } from './home.ts'

export type Job =
  | 'homes'
  | 'sign-in'
  | 'install'
  | 'connection'
  | 'settings'
  | 'trust'
  | 'dns-servers'
  | 'record'
  | 'check'
  | 'networks'
  | 'machine'
  | 'look'
  | 'add'
  | 'remove'
  | 'sign-out'
  | 'finish'
  | 'preview'
  | 'preview-step'
  | 'codes'
  | 'name-code'
  | 'forget-codes'
  | 'decode'
  | 'use-codes'
/** Where the appliance is in its setup. */
export type Stage = 'joining' | 'waiting' | 'connected' | 'sending' | 'left' | 'arriving' | 'arrived'

/** An address the machines may have to use, and why it is one. `known`: Home Assistant itself was seen there. */
export type Candidate = { address: string; why: 'announced' | 'opened' | 'opened-by-name' | 'reported'; name: string }

/** One machine and what its codes mean. `known`: whether there is a model file for it; a similar model's is used if not. */
export type CodesState = {
  id: string
  name: string
  type: Kind
  model: string
  known: 'listed' | 'similar' | 'own' | 'no'
  like: string
  heard: boolean
  fits: boolean
  /** An earlier try to work everything out was left halfway. */
  resumable: boolean
} & Look
/** Working out what isn't known. `step` is null while the machine is being read, and `result` is there at the end. */
export type DecodingState = {
  what: 'all' | 'panel' | 'more'
  parts: string[]
  part: string
  done: string[]
  step: (Step & { n: number }) | null
  notes: { tone: 'good' | 'bad'; text: string }[]
  /** What was entered for the setting so far. */
  had: string[]
  /** `kept`: the answers are, and going on asks only for what is missing. */
  result: { usable: boolean; found: string[]; missing: string[]; unsure: boolean; kept: boolean } | null
}

/** A made-up cycle on an iOS device. `steps` is empty with an LG Laundry that plays all of it by itself. */
export type Sample = {
  appliance: Kind
  steps: { state: string; left: number }[]
  step: number
  /** The device has told Home Assistant that it shows the card. It can't change before that. */
  reported: boolean
  over: boolean
}

export type State = {
  job: Job | null
  /** What the job is doing now. */
  doing: string
  /** What went wrong in the latest job, and when. `help` names an explanation in ui/help.ts. */
  error: { job: Job; text: string; help: string; at: number } | null
  /** Where the integration is on this computer, to copy it by hand. */
  component: string
  homes: FoundHome[] | null
  home: ({ url: string; reachable: boolean } & Overview) | null
  /** Where Home Assistant may be in the network. The user says which it is. */
  candidates: Candidate[]
  /** The user's answer. */
  address: string
  /** Names that were entered for an address, and the address each leads to. */
  names: Record<string, string>
  github: { url: string; code: string } | null
  /** The DNS records the appliances need. The first is for common.lgthinq.com: Home Assistant, or a proxy in front of it. */
  records: DnsRecord[]
  /** The same checks as below, at the records' addresses themselves, before the DNS record exists. */
  connection: { checks: State['checks']; ok: boolean }
  /** The proxy that Home Assistant refuses; `here`: the setup can change that. */
  untrusted: { address: string; here: boolean } | null
  dnsServers: DnsServer[] | null
  /** What each DNS server says when it is asked itself; filled when the check of the record fails. */
  dnsAnswers: DnsAnswer[]
  checks: { id: Check; state: 'waiting' | 'running' | 'ok' | 'failed'; text: string }[]
  checked: boolean
  networks: { appliances: Network[]; around: Network[] } | null
  stage: Stage | null
  keepsRegistration: boolean
  /** What kind of machine was set up just now. */
  kind: Kind | null
  machines: Machine[]
  arrivals: NewMachine[]
  /** The page that was made, if the user wanted one. */
  dashboard: string | null
  finished: boolean
  liveActivity: boolean
  sample: Sample | null
  codes: CodesState | null
  decoding: DecodingState | null
}
