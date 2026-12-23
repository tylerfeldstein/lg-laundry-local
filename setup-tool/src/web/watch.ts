// What the log says about the state of the setup: one line for each thing that is different from before. So whatever a job, Home
// Assistant or a machine changes is in the log, without each of them having to write it.
import { event } from '../transcript.ts'
import type { State } from './state.ts'

type Details = Record<string, unknown>
type Fact = { event: string; text: string; id?: string; details: Details }

/** By a name that stays the same while the thing changes. */
function facts(state: State): Map<string, Fact> {
  const all = new Map<string, Fact>()
  const { home, connection, checks, sample } = state
  if (home) {
    const { version, integration, admin, supervised, mqtt, reachable, ways, settings } = home
    all.set('home', {
      event: 'home',
      text: reachable ? 'Home Assistant answers' : 'Home Assistant doesn’t answer',
      details: {
        reachable,
        version,
        integration,
        admin,
        supervised,
        mqtt,
        ways: ways.join(','),
        ...(settings && {
          own_broker: !!settings.mqtt_server,
          own_proxy: settings.https_port === 0,
          yaml: settings.yaml,
        }),
      },
    })
  }
  for (const [where, rows] of [
    ['connection', connection.checks],
    ['network', checks],
  ] as const)
    for (const { id, state: now, text } of rows)
      if (now === 'ok' || now === 'failed')
        all.set(`${where} ${id}`, { event: 'check', text: text || id, details: { where, check: id, state: now } })
  for (const r of state.records)
    all.set(`record ${r.name}`, {
      event: 'record',
      text: 'The DNS record that is needed',
      details: { name: r.name, address: r.address },
    })
  if (state.stage)
    all.set('stage', { event: 'stage', text: 'The setup of the machine goes on', details: { stage: state.stage } })
  for (const a of state.arrivals)
    all.set(`arrival ${a.id}`, {
      event: 'arrived',
      text: 'A new machine is connected to Home Assistant',
      id: a.id,
      details: { type: a.type, model: a.model },
    })
  for (const m of state.machines)
    all.set(`machine ${m.id}`, {
      event: 'machine',
      text: m.connected === false ? 'The machine isn’t connected' : 'The machine, as Home Assistant has it',
      id: m.id,
      details: { type: m.type, model: m.model, connected: m.connected, state: m.state, model_file: m.model_file },
    })
  if (sample)
    all.set('sample', {
      event: 'sample',
      text: 'The sample of the card',
      details: { step: sample.step, of: sample.steps.length, reported: sample.reported, over: sample.over },
    })
  return all
}

/** Writes what is different since the last call. */
export class Watch {
  private before = new Map<string, string>()

  see(state: State): void {
    const now = facts(state)
    for (const [name, fact] of now) {
      const said = JSON.stringify([fact.text, fact.details])
      if (said !== this.before.get(name))
        event(
          fact.details.state === 'failed' || fact.details.reachable === false ? 'WARNING' : 'INFO',
          fact.event,
          fact.text,
          fact.details,
          fact.id,
        )
      this.before.set(name, said)
    }
    for (const name of this.before.keys())
      if (!now.has(name)) {
        const [kind, id] = name.split(' ')
        if (kind === 'machine') event('INFO', 'machine_gone', 'The machine is out of Home Assistant', {}, id)
        this.before.delete(name)
      }
  }
}
