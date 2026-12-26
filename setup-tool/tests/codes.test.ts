// The codes of a machine in the browser's setup: what is kept on this computer, and what gets to Home Assistant when, with a
// simulated panel and a Home Assistant that isn't always there. What follows from the answers is in workbench.test.ts.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { config } from '../src/config.ts'
import type { Own } from '../src/decoding/codes.ts'
import { type FieldFile, knownModels, type ModelFile, whole } from '../src/decoding/models.ts'
import type { Workbench } from '../src/decoding/workbench.ts'
import { Codes } from '../src/web/codes.ts'
import { type HomeAssistant, type Machine, type Message, Refused } from '../src/web/home.ts'
import type { CodesState } from '../src/web/state.ts'
import { Simulated } from './panel.ts'

// The same, but by the clock that vi.useFakeTimers() has too.
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number, value: unknown, { ref = true } = {}) =>
    new Promise((done) => {
      const timer = setTimeout(() => done(value), ms)
      if (!ref) (timer as { unref?: () => void }).unref?.()
    }),
}))

const DRYER = 'UDV_TI4441_US'
const dryer = knownModels().find((m) => m.models[0] === DRYER) as ModelFile
const ID = '01234567-89ab-cdef-0123-456789abcdef'
const PACE = 0.004

let captures = ''
const usual = config.capturesDir
const open: Codes[] = []
beforeEach(() => {
  captures = mkdtempSync(join(tmpdir(), 'laundry-codes-'))
  config.capturesDir = captures
})
afterEach(async () => {
  for (const codes of open.splice(0)) await codes.close()
  config.capturesDir = usual
  rmSync(captures, { recursive: true, force: true })
})

type Home = {
  own: Own | null
  saves: Own[]
  /** What every call answers with, instead of what it should. */
  down: Refused | null
  refuses: Refused | null
  /** How often the file that was there had to be kept next to the new one. */
  replaced: number
  old: boolean
  records: { number: number; time: string; data: string }[]
  /** Why Home Assistant can't use the file that is there. */
  problem: string | null
  /** Model files that this version of LG Laundry doesn't have. */
  lacks: string[]
  /** It stores the next file, but its answer doesn't arrive. */
  lost: boolean
  /** Everything the machine sends, for one whose status isn't known. */
  message: ((rec: number[]) => { body: string; about: Message }) | null
}

/** Home Assistant with a machine whose panel someone uses. */
function start(about: Partial<Machine> = {}, file = dryer) {
  const panel = new Simulated(file, 5)
  const machine: Machine = {
    id: ID,
    name: 'Nonna’s dryer',
    type: file.kind,
    model: DRYER,
    prefix: 'dryer',
    added_here: true,
    connected: true,
    state: 'idle',
    remaining: null,
    total: null,
    model_file: DRYER,
    listed: true,
    own_file: false,
    ...about,
  }
  const home: Home = {
    own: null,
    saves: [],
    down: null,
    refuses: null,
    replaced: 0,
    old: false,
    records: [],
    problem: null,
    lacks: [],
    lost: false,
    message: null,
  }
  /** How it sees the machine now. */
  const seen = () => {
    const own_file = !!home.own && !home.problem
    return { ...machine, own_file, listed: own_file || machine.listed, file_problem: home.problem }
  }
  const up = () => {
    if (home.down) throw home.down
  }
  const ha = {
    records: async (_: string, after: number) => {
      up()
      const data = Buffer.from(panel.rec).toString('hex')
      if (home.records.at(-1)?.data !== data)
        home.records.push({ number: home.records.length + 1, time: new Date().toISOString(), data })
      const said = { ...seen(), age: 0, last: home.records.length }
      const records = home.records.filter((r) => r.number > after)
      if (!home.message) return { ...said, records }
      const frames = records.map((r) => {
        const { body, about } = home.message?.([...Buffer.from(r.data, 'hex')]) ?? { body: '', about: { starts: '' } }
        return { number: r.number, time: r.time, body, starts: about.starts }
      })
      const like = home.message(panel.rec).about
      return { ...said, records: [], frames, messages: [{ ...like, different: home.records.length }] }
    },
    appliances: async () => {
      up()
      return { appliances: [seen()], new: [] }
    },
    saveModel: async (now: Own, replace = false) => {
      up()
      if (home.refuses) throw home.refuses
      if (now.extends && home.lacks.includes(now.extends))
        throw new Refused(`it extends '${now.extends}', which isn't one of the integration's model files`, '400')
      if (replace) home.replaced++
      home.problem = null
      home.own = JSON.parse(JSON.stringify(now))
      home.saves.push(home.own as Own)
      if (home.lost) throw unreachable()
      return { file: '' }
    },
    ownModel: async () => {
      up()
      if (home.old) throw new Refused('Home Assistant answered 405', '405')
      if (!home.own) throw new Refused('Home Assistant answered 404', '404')
      return home.own
    },
    forgetModel: async () => {
      up()
      if (home.old) throw new Refused('Home Assistant answered 405', '405')
      if (!home.own) throw new Refused('Home Assistant answered 404', '404')
      home.own = null
    },
  } as unknown as HomeAssistant
  /** Opens the page, again if it was open. */
  const page = async (more: Partial<Machine> = {}) => {
    let state: CodesState | undefined
    const codes = new Codes(ha, { ...seen(), ...more }, (now) => (state = now), PACE)
    open.push(codes)
    await codes.open()
    return { codes, now: () => state as CodesState }
  }
  return { panel, machine, home, page }
}
const setting = (state: CodesState, key: string) => state.view.settings.find((s) => s.key === key)
const unreachable = () => new Refused('Home Assistant can’t be reached', 'unreachable')
const kept = (model = DRYER) => JSON.parse(readFileSync(join(captures, `codes-${model}.json`), 'utf8'))

describe('saving', () => {
  it('has a name in Home Assistant a moment later, and changes that come together as one', async () => {
    const { panel, home, page } = start()
    panel.set('course', 0x7b)
    const { codes, now } = await page()
    expect(now()).toMatchObject({ known: 'listed', heard: true, fits: true, trouble: null })
    await codes.answer('course', 'Quilt')
    codes.rename('course', '0x04', 'Bedding')
    codes.rename('course', '0x05', 'Nonna’s Rug')
    expect(now().view.saved).toBe(false)
    await vi.waitFor(() => expect(now()).toMatchObject({ known: 'own', view: { saved: true } }))
    expect(home.saves).toHaveLength(1)
    expect(home.own).toMatchObject({ models: [DRYER], extends: DRYER })
    expect(whole(home.own as ModelFile).fields.course?.values).toMatchObject({
      '0x7B': 'Quilt',
      // The integration has a word for this one.
      '0x04': 'bedding',
      '0x05': 'Nonna’s Rug',
    })
  })

  it('takes the file out again when everything is undone', async () => {
    const { panel, home, page } = start()
    panel.set('course', 0x7b)
    const { codes, now } = await page()
    await codes.answer('course', 'Quilt')
    await vi.waitFor(() => expect(home.own).not.toBeNull())
    codes.undo()
    await vi.waitFor(() => expect(now()).toMatchObject({ known: 'listed', view: { saved: true } }))
    expect(home.own).toBeNull()
  })

  it('waits until Home Assistant could read the machine, and keeps everything until then', async () => {
    const { panel, home, page } = start({ model: 'NEW', model_file: null, listed: false })
    const { codes, now } = await page()
    expect(now()).toMatchObject({ known: 'no', view: { needs: ['state', 'remaining'] } })
    panel.choose('course', 3)
    await codes.answer('course', 'Normal')
    await codes.close()
    expect(home.saves).toEqual([])
    const again = await page()
    expect(again.now().view.answers).toMatchObject([{ label: 'Normal' }])
    expect(kept('NEW').answers).toHaveLength(1)
  })

  it('says that Home Assistant is away, keeps what was said, and saves it once it’s back', async () => {
    const { panel, home, page } = start()
    panel.set('course', 0x7b)
    const { codes, now } = await page()
    home.down = unreachable()
    codes.rename('course', '0x7B', 'Quilt')
    await vi.waitFor(() => expect(now().trouble?.kind).toBe('offline'))
    // What the machine shows can't be compared with anything now.
    await expect(codes.answer('course', 'Bedding')).rejects.toMatchObject({ code: 'offline' })
    expect(kept().names.course).toEqual({ '0x7B': 'Quilt' })
    home.down = null
    await vi.waitFor(() => expect(now()).toMatchObject({ trouble: null, view: { saved: true } }))
    expect(home.own?.fields.course?.values).toMatchObject({ '0x7B': 'Quilt' })
  })

  it('says why Home Assistant refused the file, and tries it again only after another change', async () => {
    const { page, home } = start()
    const { codes, now } = await page()
    home.refuses = new Refused('course must list its codes', '400')
    codes.rename('course', '0x03', 'Quilt')
    await vi.waitFor(() => expect(now().trouble).toMatchObject({ kind: 'refused' }))
    expect(now().trouble?.text).toContain('course must list its codes')
    home.refuses = null
    for (let i = 0; i < 5; i++) await codes.poll()
    expect(home.saves).toEqual([])
    expect(now().trouble?.kind).toBe('refused')
    codes.rename('course', '0x03', 'Bedding')
    await vi.waitFor(() => expect(now()).toMatchObject({ trouble: null, view: { saved: true } }))
  })

  it('says so when Home Assistant can’t write the file', async () => {
    const { page, home } = start()
    const { codes, now } = await page()
    home.refuses = new Refused('Home Assistant can’t write to its folder.', '500')
    codes.rename('course', '0x03', 'Quilt')
    await vi.waitFor(() => expect(now().trouble?.text).toContain('can’t write to its folder'))
    expect(now().view.saved).toBe(false)
  })

  it('sends what is still waiting when the page is closed', async () => {
    const { page, home } = start()
    const { codes } = await page()
    codes.rename('course', '0x03', 'Quilt')
    expect(home.saves).toEqual([])
    await codes.close()
    expect(home.saves).toHaveLength(1)
  })
})

describe('what the machine reports', () => {
  it('goes on after Home Assistant was restarted and counts from the beginning', async () => {
    const { panel, home, page } = start()
    const { codes, now } = await page()
    for (const code of [3, 4, 5]) {
      panel.set('course', code)
      await codes.poll()
    }
    home.records.length = 0
    panel.set('course', 0x7b)
    await codes.poll()
    expect(setting(now(), 'course')?.code).toBe('0x7B')
    expect(setting(now(), 'course')?.codes.filter((c) => c.seen).length).toBeGreaterThanOrEqual(4)
  })

  it('is what the panel shows once the dial has come to rest', async () => {
    const { panel, page } = start()
    const { codes, now } = await page()
    panel.set('course', 0x7b)
    // Nobody looked since the dial was turned.
    await codes.answer('course', 'Quilt')
    expect(setting(now(), 'course')?.codes.find((c) => c.code === '0x7B')?.label).toBe('Quilt')
  })

  it('can’t be named while the machine isn’t connected', async () => {
    const { machine, page } = start()
    const { codes, now } = await page()
    machine.connected = false
    await expect(codes.answer('course', 'Quilt')).rejects.toMatchObject({ code: 'silent' })
    expect(now().view.answers).toEqual([])
  })

  it('is there before the model is known, and can be named from then on', async () => {
    const { machine, page, home } = start({ model: null, model_file: null, listed: false })
    const { codes, now } = await page()
    expect(now()).toMatchObject({ model: '', heard: true })
    expect(() => codes.add('Night', 'switch')).toThrow('isn’t known yet')
    expect(readdirSync(captures)).toEqual([])
    Object.assign(machine, { model: DRYER, model_file: DRYER, listed: true })
    await codes.poll()
    expect(now()).toMatchObject({ model: DRYER, known: 'listed' })
    codes.rename('course', '0x03', 'Quilt')
    await vi.waitFor(() => expect(home.own?.models).toEqual([DRYER]))
  })

  it('is found in messages that Home Assistant doesn’t know, and the file says where', async () => {
    const { panel, home, page } = start({ model: 'NEW', model_file: null, listed: false })
    const record = { starts: '30 0A', at: 4, size: dryer.size, length: dryer.size + 4 }
    home.message = (rec) => ({
      body: Buffer.from([0x30, 0x0a, 1, 2, ...rec]).toString('hex'),
      about: { starts: '30 0A', length: rec.length + 4, different: 1, record },
    })
    const { codes, now } = await page()
    expect(now().heard).toBe(false)
    const turn = async (code: number) => {
      panel.choose('course', code)
      await codes.poll()
    }
    // A machine that is off sends other things too, so it waits a while for a status that is known.
    await vi.waitFor(async () => {
      for (const code of [3, 4, 5]) await turn(code)
      expect(now().heard).toBe(true)
    })
    expect(now().view.bytes).toHaveLength(dryer.size)
    codes.place('state', { at: dryer.state.at, values: { '0x01': 'idle' } })
    codes.place('remaining', dryer.remaining)
    await vi.waitFor(() => expect(home.own).toMatchObject({ models: ['NEW'], size: dryer.size, record }))
  })
})

describe('what is kept on this computer', () => {
  it('comes back when the page is opened again, for every machine of this model', async () => {
    const { panel, page } = start()
    panel.set('course', 0x7b)
    const first = await page()
    await first.codes.answer('course', 'Quilt')
    await first.codes.close()
    const { codes, now } = await page({ id: 'another', name: 'The other one' })
    expect(now()).toMatchObject({ known: 'own', view: { saved: true, canUndo: false } })
    expect(setting(now(), 'course')?.value).toBe('Quilt')
    const [answer] = now().view.answers
    codes.correct(answer?.id ?? 0, 'Bedding')
    expect(setting(now(), 'course')?.value).toBe('Bedding')
  })

  it('goes to Home Assistant the next time if it didn’t get there', async () => {
    const { home, page } = start()
    const first = await page()
    home.down = unreachable()
    first.codes.rename('course', '0x03', 'Quilt')
    await first.codes.close()
    home.down = null
    const { now } = await page()
    await vi.waitFor(() => expect(now().view.saved).toBe(true))
    expect(home.own?.fields.course?.values).toMatchObject({ '0x03': 'Quilt' })
  })

  it('stops nothing when it is broken or from a later version, and isn’t deleted', async () => {
    const { page } = start()
    for (const text of ['{"v":1,"mod', JSON.stringify({ v: 9, model: DRYER })]) {
      writeFileSync(join(captures, `codes-${DRYER}.json`), text)
      const { codes, now } = await page()
      expect(now().heard).toBe(true)
      codes.skip('switches', true)
      const aside = readdirSync(captures).filter((f) => f.includes('unreadable'))
      expect(aside.map((f) => readFileSync(join(captures, f), 'utf8'))).toContain(text)
      expect(kept().skipped).toEqual(['switches'])
      await codes.close()
      await new Promise((done) => setTimeout(done, 2))
    }
    // Nothing half written is left over.
    expect(readdirSync(captures).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it('says so when it can’t be kept', async () => {
    const { page } = start()
    const { codes, now } = await page()
    const file = join(captures, 'a file')
    writeFileSync(file, '')
    Object.assign(codes, { file: join(file, 'x.json') })
    codes.skip('switches', true)
    expect(now().trouble?.kind).toBe('disk')
  })
})

describe('the user’s file from an earlier version', () => {
  const mine: Own = {
    models: [DRYER],
    extends: DRYER,
    fields: { course: { ...(dryer.fields.course as FieldFile), values: { '0x7B': 'Nonna’s Quilt' } } },
  }

  it('stays as it is, and what is said now is added to it', async () => {
    const { home, page } = start()
    home.own = mine
    const { codes, now } = await page()
    expect(now()).toMatchObject({ known: 'own', view: { saved: true } })
    for (let i = 0; i < 5; i++) await codes.poll()
    expect(home.saves).toEqual([])
    codes.rename('course', '0x7C', 'Rug')
    await vi.waitFor(() => expect(home.saves).toHaveLength(1))
    expect(home.own?.fields.course?.values).toEqual({ '0x7B': 'Nonna’s Quilt', '0x7C': 'Rug' })
    codes.undo()
    await vi.waitFor(() => expect(home.own).toEqual(mine))
  })

  it('isn’t replaced when the integration is too old to show it', async () => {
    const { home, page } = start()
    home.own = mine
    home.old = true
    const { codes, now } = await page()
    expect(now()).toMatchObject({ known: 'own', trouble: { kind: 'old' } })
    codes.rename('course', '0x03', 'Quilt')
    await codes.close()
    expect(home.own).toEqual(mine)
  })

  it('is found on this computer when the integration is too old and it was made here', async () => {
    const { home, page } = start()
    const first = await page()
    home.old = true
    first.codes.rename('course', '0x03', 'Quilt')
    await first.codes.close()
    const { now } = await page()
    expect(now()).toMatchObject({ known: 'own', trouble: null, view: { saved: true } })
  })
})

describe('the user’s file, or the machine’s, isn’t what this setup expects', () => {
  const course = (values: Record<string, string>) => ({ ...(dryer.fields.course as FieldFile), values })

  it('isn’t replaced when Home Assistant can’t use it, until the user says so', async () => {
    const { home, page } = start()
    home.own = { models: [DRYER], size: dryer.size - 1, fields: { course: course({ '0x03': 'Grandma’s Quilt' }) } }
    home.problem = 'it is for a status of 24 bytes, and the machine sends 25.'
    const { own } = home
    const first = await page()
    expect(first.now()).toMatchObject({ known: 'own', trouble: { kind: 'file' } })
    expect(first.now().trouble?.text).toContain('it is for a status of 24 bytes, and the machine sends 25. You')
    first.codes.rename('course', '0x03', 'Night')
    for (let i = 0; i < 5; i++) await first.codes.poll()
    await first.codes.close()
    expect(home.own).toBe(own)
    const { codes, now } = await page()
    expect(setting(now(), 'course')?.codes.find((c) => c.code === '0x03')?.label).toBe('Night')
    await codes.takeOver()
    await vi.waitFor(() => expect(now()).toMatchObject({ trouble: null, view: { saved: true } }))
    expect(home.own?.fields.course?.values).toMatchObject({ '0x03': 'Night' })
    expect(home.replaced).toBe(1)
    await expect(codes.takeOver()).rejects.toThrow('no file to replace')
  })

  it('counts again once it was corrected there, and isn’t replaced any more', async () => {
    const { home, page } = start()
    home.own = { models: [DRYER], extends: DRYER, fields: { course: course({ '0x03': 'Grandma’s Quilt' }) } }
    home.problem = 'it has a mistake'
    const { codes, now } = await page()
    codes.rename('course', '0x04', 'Dog Bed')
    // The page only learns about it when it looks, and someone may press the button before that.
    home.problem = null
    await expect(codes.takeOver()).rejects.toThrow('nothing was replaced')
    await vi.waitFor(() => expect(now()).toMatchObject({ trouble: null, view: { saved: true } }))
    expect(home.own.fields.course?.values).toMatchObject({ '0x03': 'Grandma’s Quilt', '0x04': 'Dog Bed' })
    expect(home.replaced).toBe(0)
  })

  it('stays while Home Assistant doesn’t have the new file for the model', async () => {
    const { home, page } = start({ model_file: null, listed: false })
    // Made by this app for a model that nobody knew then, with exactly what the file has that the app got since.
    const { models: _, ...rest } = dryer
    home.own = { ...JSON.parse(JSON.stringify(rest)), models: [DRYER], source: 'Decoded with LG Laundry Setup' }
    home.lacks.push(DRYER)
    const own = JSON.stringify(home.own)
    const { codes } = await page()
    for (let i = 0; i < 20; i++) await codes.poll()
    await codes.close()
    expect(JSON.stringify(home.own)).toBe(own)
  })

  it('stays there when everything here is deleted, because it wasn’t made here', async () => {
    const { home, page } = start()
    // It has a typing mistake, so nobody can hand it over.
    home.problem = 'it isn’t JSON'
    const { codes, now } = await page()
    codes.rename('course', '0x03', 'Night')
    await codes.forget()
    expect(home.problem).not.toBeNull()
    expect(now()).toMatchObject({ round: 1, trouble: { kind: 'file' }, view: { canUndo: false } })
  })

  it('waits until LG Laundry in Home Assistant knows the model too, and then sends it by itself', async () => {
    const { machine, home, page } = start({ listed: false, model_file: 'RC90U2_WW' })
    home.lacks = [DRYER]
    const { codes, now } = await page()
    expect(now()).toMatchObject({ known: 'listed', trouble: { kind: 'old' } })
    codes.rename('course', '0x03', 'Quilt')
    for (let i = 0; i < 5; i++) await codes.poll()
    expect(home.saves).toEqual([])
    expect(now()).toMatchObject({ trouble: { kind: 'old' }, view: { saved: false } })
    Object.assign(machine, { listed: true, model_file: DRYER })
    home.lacks = []
    await codes.poll()
    await vi.waitFor(() => expect(now()).toMatchObject({ trouble: null, view: { saved: true } }))
    expect(home.own?.extends).toBe(DRYER)
  })

  it('says to update LG Laundry when it refuses a file because it doesn’t have the one that is extended', async () => {
    const { home, page } = start()
    home.lacks = [DRYER]
    const { codes, now } = await page()
    codes.rename('course', '0x03', 'Quilt')
    await vi.waitFor(() => expect(now().trouble).toMatchObject({ kind: 'old' }))
    expect(now().trouble?.text).toContain('Update LG Laundry')
  })

  it('takes nothing away when Home Assistant knows more about the model than this setup', async () => {
    for (const [about, own] of [
      [{ model: 'WASHNEW', model_file: 'WASHNEW', listed: true }, null],
      [{ model: 'WASHNEWER', model_file: 'WASHNEW', listed: false }, null],
      [{ model: 'WASHNEWER' }, { models: ['WASHNEWER'], extends: 'WASHNEW', fields: {} }],
    ] as [Partial<Machine>, Own | null][]) {
      const { panel, home, page } = start(about)
      home.own = own
      const { codes, now } = await page()
      expect(now()).toMatchObject({ trouble: { kind: 'app-old' }, offer: { ready: false } })
      expect(now().known).toBe(own ? 'own' : about.listed ? 'listed' : 'no')
      codes.place('state', { at: dryer.state.at, values: { '0x01': 'idle' } })
      codes.place('remaining', dryer.remaining)
      panel.choose('course', 3)
      await codes.poll()
      await codes.close()
      expect(home.saves).toEqual([])
      expect(home.own).toEqual(own)
    }
  })

  it('offers the file that LG Laundry has for the model by now, with the names that the user gave', async () => {
    const { home, page } = start()
    const old = knownModels().find((m) => m.models[0] === 'RC90U2_WW') as ModelFile
    home.own = {
      models: [DRYER],
      extends: 'RC90U2_WW',
      fields: { course: { ...(old.fields.course as FieldFile), values: { '0x03': 'Coton' } } },
    }
    const { codes, now } = await page()
    expect(now()).toMatchObject({ known: 'own', trouble: { kind: 'listed' }, offer: { ready: false } })
    codes.useListed()
    expect(now().trouble).toBeNull()
    await vi.waitFor(() => expect(now().view.saved).toBe(true))
    expect(home.own?.extends ?? DRYER).toBe(DRYER)
    await codes.close()
    expect((await page()).now().trouble).toBeNull()
  })

  it('keeps the user’s file until Home Assistant has the one that counts after it', async () => {
    const { home, page } = start()
    const own: Own = { models: [DRYER], extends: 'RC90U2_WW', fields: {} }
    home.own = own
    home.lacks = [DRYER]
    const { codes, now } = await page()
    codes.useListed()
    await vi.waitFor(() => expect(now().trouble).toMatchObject({ kind: 'old' }))
    expect(home.own).toEqual(own)
    home.lacks = []
    codes.skip('switches', true)
    await vi.waitFor(() => expect(home.own).toBeNull())
  })

  it('says nothing about a file that someone wrote themselves', async () => {
    const { home, page } = start()
    const { state, remaining, size, kind } = dryer
    home.own = { models: [DRYER], kind, size, state, remaining, fields: { course: course({ '0x03': 'Night' }) } }
    expect((await page()).now()).toMatchObject({ known: 'own', trouble: null })
  })
})

describe('what was changed somewhere else', () => {
  /** Two names were given here, and Home Assistant has them. */
  const changed = async () => {
    const it = start()
    const { codes, now } = await it.page()
    codes.rename('course', '0x03', 'Coton')
    codes.rename('course', '0x05', 'Silk')
    await vi.waitFor(() => expect(now().view.saved).toBe(true))
    await codes.close()
    return it
  }
  const label = (state: CodesState, code: string) => setting(state, 'course')?.codes.find((c) => c.code === code)?.label

  it('counts, and an unrelated name doesn’t take it back', async () => {
    const { home, page } = await changed()
    const field = home.own?.fields.course as FieldFile
    field.values = { ...field.values, '0x03': 'Cotton' }
    const { codes, now } = await page()
    expect([label(now(), '0x03'), label(now(), '0x05')]).toEqual(['Cotton', 'Silk'])
    codes.rename('course', '0x04', 'Night')
    await vi.waitFor(() => expect(now().view.saved).toBe(true))
    expect(home.own?.fields.course?.values).toMatchObject({ '0x03': 'Cotton', '0x04': 'Night', '0x05': 'Silk' })
  })

  it('is asked about when the file is gone, and nothing is put back before', async () => {
    const { home, page } = await changed()
    home.own = null
    const first = await page()
    expect(first.now()).toMatchObject({ trouble: { kind: 'gone' }, view: { saved: false } })
    expect(first.now().trouble?.text).toContain('isn’t in Home Assistant any more')
    for (let i = 0; i < 5; i++) await first.codes.poll()
    await first.codes.close()
    expect(home.own).toBeNull()
    const again = await page()
    await again.codes.takeOver()
    await vi.waitFor(() => expect(again.now()).toMatchObject({ trouble: null, view: { saved: true } }))
    expect((home.own as Own | null)?.fields.course?.values).toMatchObject({ '0x03': 'Coton' })
    await again.codes.close()
    // The other answer to that question.
    home.own = null
    const last = await page()
    await last.codes.forget()
    expect(last.now()).toMatchObject({ known: 'listed', trouble: null, view: { saved: true } })
    expect(home.own).toBeNull()
  })

  it('isn’t what happened when only Home Assistant’s answer was lost', async () => {
    const { panel, home, page } = start()
    panel.set('course', 0x7b)
    const first = await page()
    home.lost = true
    await first.codes.answer('course', 'Quilt')
    await first.codes.close()
    expect(home.own).not.toBeNull()
    home.lost = false
    const { codes, now } = await page()
    expect(now()).toMatchObject({ trouble: null, view: { saved: true } })
    codes.remove(now().view.answers[0]?.id ?? 0)
    await vi.waitFor(() => expect(now().view.saved).toBe(true))
    expect(home.own).toBeNull()
  })
})

it('sends what only follows from listening, without anybody saying more', async () => {
  const { panel, home, page } = start()
  const { codes, now } = await page()
  codes.rename('course', '0x03', 'Quilt')
  await vi.waitFor(() => expect(home.saves).toHaveLength(1))
  // Another place turns out to be right, as when the time goes on and the length of the cycle doesn't.
  const bench = (codes as unknown as { bench: Workbench }).bench
  const pending = vi.spyOn(bench, 'pending')
  const file = { ...(home.own as Own), name: 'Another' }
  pending.mockImplementation(() => (home.own?.name === 'Another' ? undefined : { file }))
  panel.set('course', 5)
  // The page looks more often than it saves, which must not put the save off for good.
  await vi.waitFor(
    async () => {
      await codes.poll()
      expect(home.own?.name).toBe('Another')
    },
    { interval: 1 },
  )
  expect(now().trouble).toBeNull()
})

/**
 * Someone turns the dial and presses Enter, by a clock that the tests turn. The page looks every 1.5 seconds, and Home
 * Assistant's clock is seven minutes ahead. A machine that `pushes` says so at once when something changes; every other one
 * only when it is asked, every two seconds. One that is `mute` pushes and never answers.
 */
async function atTheMachine(how: 'pushes' | 'answers' | 'mute') {
  const it = start({ model: 'NEW', model_file: null, listed: false })
  const { panel, home, machine } = it
  let [spoke, asked, pushes, unanswered, unasked] = [Date.now(), 0, false, false, 0]
  const report = () => {
    const data = Buffer.from(panel.rec).toString('hex')
    // As in hub.py, Appliance.notice.
    const other = home.records.length > 0 && home.records.at(-1)?.data !== data
    if (other) unasked += Number(unanswered)
    else if (spoke < asked) unasked = 0
    if (other && (spoke >= asked || unasked > 1)) pushes = true
    unanswered = false
    spoke = Date.now()
    if (home.records.at(-1)?.data !== data)
      home.records.push({ number: home.records.length + 1, time: new Date(spoke + 420_000).toISOString(), data })
  }
  const records = async (_: string, after: number, fresh = false) => {
    const now = Date.now()
    if ((fresh && spoke >= asked) || (now - asked >= 2000 && now - spoke >= 1000)) {
      unanswered = spoke < asked
      asked = now
      if (how !== 'mute') setTimeout(report, 150)
    }
    const age = Math.round((now - spoke) / 10) / 100
    return { ...machine, age, pushes, last: home.records.length, records: home.records.filter((r) => r.number > after) }
  }
  report()
  let state: CodesState | undefined
  const ha = { records, appliances: async () => ({ appliances: [], new: [] }) } as unknown as HomeAssistant
  const codes = new Codes(ha, machine, (now) => (state = now))
  open.push(codes)
  await codes.open()
  const looking = setInterval(() => void codes.poll(), 1500)
  onTestFinished(() => clearInterval(looking))
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const turn = (code: number) => {
    panel.choose('course', code)
    if (how !== 'answers') setTimeout(report, 40)
  }
  /** `name` is saved for the code that is returned, or it isn't saved and this is null. */
  const enter = async (name: string, meanwhile?: () => Promise<void>) => {
    const answers = () => kept('NEW').answers as { value: string; rec: number[] }[]
    const saving = codes.answer('course', name, state?.view.at).then(
      () => answers().findLast((a) => a.value === name)?.rec[dryer.fields.course?.at ?? -1],
      (e: Refused) => {
        expect(e.message).toContain('nothing was saved')
        return null
      },
    )
    await meanwhile?.()
    await pass(9000)
    return saving
  }
  return { ...it, codes, now: () => state as CodesState, pass, turn, enter }
}

describe('a name belongs to the course that the person had in front of them', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const TIMES = [100, 300, 600, 1000, 1500, 2000]

  it.each(['pushes', 'answers', 'mute'] as const)(
    'when the dial is turned right after Enter, and it %s',
    async (how) => {
      const { turn, enter, pass } = await atTheMachine(how)
      for (const [i, ms] of TIMES.entries()) {
        // One that is asked needs a moment to answer, and nobody's hand is at the dial that soon.
        if (how === 'answers' && ms < 200) continue
        turn(3 + 2 * i)
        await pass(6000 + i * 370)
        const then = async () => {
          await pass(ms)
          turn(4 + 2 * i)
        }
        expect(await enter(`Course ${i}`, then), `${ms} ms after`).toBe(3 + 2 * i)
      }
    },
  )

  it.each(['pushes', 'answers', 'mute'] as const)('when it was turned right before Enter, and it %s', async (how) => {
    const { turn, enter, pass } = await atTheMachine(how)
    turn(3)
    await pass(6000)
    expect(await enter('First')).toBe(3)
    for (const [i, ms] of TIMES.entries()) {
      // The next name was typed already.
      turn(4 + i)
      await pass(ms)
      expect(await enter(`Course ${i}`), `${ms} ms before`).toBe(4 + i)
      await pass(i * 370)
    }
  })

  it('when it is the first name, and the machine said so before Enter', async () => {
    for (const ms of TIMES) {
      const { turn, enter, pass, codes } = await atTheMachine('pushes')
      await pass(5000)
      turn(4)
      await pass(ms)
      expect(await enter('First'), `${ms} ms before`).toBe(4)
      await codes.close()
      rmSync(join(captures, 'codes-NEW.json'))
    }
  })

  it('and isn’t saved for either if that isn’t clear', async () => {
    const { turn, enter, pass, now } = await atTheMachine('pushes')
    await pass(5000)
    const before = now().view.at
    turn(4)
    while (now().view.at === before) await pass(100)
    const on = async () => {
      await pass(100)
      turn(5)
    }
    // The page has just shown the course, and the next one comes at once.
    expect(await enter('First', on)).toBeNull()
    expect(now().view.answers).toEqual([])
    expect(await enter('First')).toBe(5)
  })

  it('when it waited in the page while another one was saved, and when the page was loaded anew', async () => {
    const { codes, turn, pass, now } = await atTheMachine('pushes')
    turn(3)
    await pass(6000)
    const [shown, clicked] = [now().view.at, Date.now()]
    turn(4)
    await pass(10_000)
    const saving = codes.answer('course', 'Third', shown, clicked)
    await pass(6000)
    await saving
    expect(kept('NEW').answers[0].rec[dryer.fields.course?.at ?? -1]).toBe(3)
  })

  // The page sends one after the other, and the setup may still be busy with the last one. Someone very quick is asked to
  // enter one again now and then, but no name ends up at another course.
  it.each([
    ['pushes', 3000, 300, 11],
    // It takes two changes to find out that it says so by itself.
    ['mute', 3000, 200, 9],
    ['answers', 3500, 300, 11],
    ['pushes', 900, 300, 0],
    ['mute', 700, 200, 0],
  ] as const)('all around the dial, on a machine that %s, with %i ms for each', async (how, typing, on, least) => {
    const { codes, turn, enter, pass, now } = await atTheMachine(how)
    await pass(6000)
    expect(await enter('Course 1')).toBe(1)
    let line: Promise<unknown> = Promise.resolve()
    const dial = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    for (const code of dial) {
      turn(code)
      await pass(typing)
      const [shown, clicked] = [now().view.at, Date.now()]
      codes.ask()
      line = line.then(() => codes.answer('course', `Course ${code}`, shown, clicked)).catch(() => {})
      await pass(on)
    }
    await pass(90_000)
    await line
    const answers: { value: string; rec: number[] }[] = kept('NEW').answers
    for (const a of answers) expect(a.value).toBe(`Course ${a.rec[dryer.fields.course?.at ?? -1]}`)
    expect(answers.length).toBeGreaterThanOrEqual(least)
  })

  it('with a byte that goes up all the time', async () => {
    const { codes, panel, turn, enter, pass } = await atTheMachine('answers')
    const spare = panel.rec.length - 1
    const counting = setInterval(() => {
      panel.rec[spare] = ((panel.rec[spare] ?? 0) + 1) & 255
    }, 1000)
    onTestFinished(() => clearInterval(counting))
    turn(3)
    await pass(40_000)
    expect(await enter('Third', async () => pass(500).then(() => turn(4)))).toBe(3)
    expect(codes.id).toBe(ID)
  })

  it('without waiting long for a machine that never answers', async () => {
    const { codes, pass, now } = await atTheMachine('mute')
    await pass(20_000)
    let done = false
    const saving = codes.answer('course', 'First', now().view.at).then(() => (done = true))
    await pass(2000)
    expect(done).toBe(true)
    await saving
  })
})

it('refuses a check of a name that isn’t there any more', async () => {
  const { page } = start()
  const { codes } = await page()
  codes.rename('course', '0x03', 'Jeans')
  expect(() => codes.check('course', '0x03', true, 'heavy_duty')).toThrow()
  codes.check('course', '0x03', true, 'Jeans')
})

it('starts over, here and in Home Assistant', async () => {
  const { home, page } = start()
  const { codes, now } = await page()
  codes.rename('course', '0x03', 'Quilt')
  await vi.waitFor(() => expect(home.own).not.toBeNull())
  await codes.forget()
  expect(home.own).toBeNull()
  expect(now()).toMatchObject({ known: 'listed', round: 1, view: { answers: [], canUndo: false, saved: true } })
  expect(kept()).toMatchObject({ names: {}, own: null, sent: null })
})

it('makes a file to offer, without anything that says whose machine it is', async () => {
  const { panel, page } = start()
  panel.set('course', 0x7b)
  const { codes } = await page()
  await codes.answer('course', 'Quilt')
  const { name, text, url, problems, unfinished } = codes.share('DLEX4200B')
  expect(unfinished).toBe(false)
  expect(name).toBe(`${DRYER}.json`)
  expect(url).toMatch(/^https:\/\/github\.com\//)
  expect(problems).toEqual([])
  expect(text).toContain('Quilt')
  for (const secret of [ID, 'Nonna', captures]) expect(text + url).not.toContain(secret)
})

it('makes something for an issue when the time can’t be found, with all that was said', async () => {
  const { panel, page } = start({ model: 'NEW', model_file: null, listed: false })
  const { codes, now } = await page()
  expect(() => codes.share('DLEX4200B')).toThrow('isn’t enough')
  for (const code of [3, 4, 5]) {
    panel.choose('course', code)
    await codes.answer('course', `Course ${code}`)
  }
  expect(now().offer.ready).toBe(false)
  const { text, unfinished, problems } = codes.share('DLEX4200B')
  expect(unfinished).toBe(true)
  expect(problems).toEqual([])
  for (const code of [3, 4, 5]) expect(text).toContain(`Course ${code}`)
  for (const secret of [ID, 'Nonna', captures]) expect(text).not.toContain(secret)
})

it('offers no status that has something private in it', async () => {
  const { panel, page } = start()
  panel.set('course', 0x7b)
  const { codes } = await page()
  await codes.answer('course', 'Quilt')
  const { samples } = JSON.parse(codes.share('DLEX4200B').text)
  const data = String(samples.at(-1).data)
  // Such as the machine's address, which this setup knows.
  expect(codes.share('DLEX4200B', [data.slice(-12)]).text).not.toContain(data)
})
