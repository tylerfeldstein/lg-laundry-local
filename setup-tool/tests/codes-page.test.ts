// The page with a machine's codes: what it is about when the machine changes, what it makes of what is typed, and what it shows.
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { CodeView, SettingView, Task, View } from '../src/decoding/types.ts'
import type { State } from '../src/web/state.ts'
import {
  advice,
  alsoChanged,
  type Doing,
  first,
  follow,
  isUnknown,
  sameCode,
  settingOf,
  start,
  still,
  stuck,
  toCheck,
  twices,
} from '../ui/screens/codes/now.ts'
import { knownSetting, minutesOf, readValue, suggest, wordsFor } from '../ui/screens/codes/words.ts'

const TIME = '2026-01-01T10:00:00Z'
const code = (code: string, label: string, more: Partial<CodeView> = {}): CodeView => ({
  code,
  value: label ? label.toLowerCase().replaceAll(' ', '_') : null,
  label,
  from: 'similar',
  checked: null,
  seen: false,
  now: false,
  answers: [],
  rivals: [],
  ...more,
})
const setting = (key: string, title: string, more: Partial<SettingView> = {}): SettingView => ({
  key,
  title,
  what: 'choice',
  value: '',
  code: '',
  from: 'similar',
  certainty: 'sure',
  bytes: [1],
  codes: [],
  twice: [],
  others: [],
  ...more,
})
const tasks = (more: Partial<Record<Task['id'], Partial<Task>>> = {}): Task[] =>
  (['courses', 'choices', 'switches', 'times', 'states', 'check'] as const).map((id) => ({
    id,
    done: 0,
    of: null,
    state: 'open',
    needed: false,
    ...more[id],
  }))
const change = (...of: string[][]) => ({
  n: 1,
  time: TIME,
  bytes: of.map((keys, at) => ({ at, from: '0x00', to: '0x01', of: keys })),
})
const COURSE = setting('course', 'Course', {
  value: 'Heavy Duty',
  code: '0x01',
  codes: [
    code('0x01', 'Heavy Duty', { now: true, seen: true }),
    code('0x02', 'Towels', { checked: 'yes' }),
    code('0x03', 'Bedding'),
  ],
})
const SPIN = setting('spin', 'Spin', {
  code: '0x11',
  codes: [code('0x11', '', { now: true, seen: true, from: 'you' })],
})
const TURBO = setting('turbo_wash', 'TurboWash', { what: 'switch', value: 'On' })
const STATUS = setting('state', 'Status', { what: 'state', value: 'Idle', code: '0x01', codes: [code('0x01', 'Idle')] })
const view = (more: Partial<View> = {}): View => ({
  at: TIME,
  settings: [STATUS, COURSE, SPIN, TURBO],
  changes: [],
  answers: [],
  tasks: tasks(),
  needs: [],
  saved: true,
  canUndo: false,
  bytes: [{ at: 0, code: '0x01', of: ['course'], changes: true }],
  ...more,
})
const at = (key: string): Doing => ({ do: 'name', key })

describe('what the page is about', () => {
  it('goes to what was changed on the machine', () => {
    expect(follow(view({ changes: [change(['turbo_wash'])] }), at('course'), false)).toEqual(at('turbo_wash'))
    expect(follow(view({ changes: [change(['state'])] }), at('course'), false)).toEqual(at('state'))
  })
  it('a course brings its own spin with it, so it is about the course', () => {
    const both = view({ changes: [change(['spin'], ['remaining'], ['course'])] })
    expect(follow(both, at('turbo_wash'), false)).toEqual(at('course'))
    expect(alsoChanged(both, 'course').map((s) => s.key)).toEqual(['spin'])
  })
  it('stays while someone types, checks, or adds a setting', () => {
    const now = view({ changes: [change(['turbo_wash'])] })
    for (const doing of [{ do: 'check' }, { do: 'add' }] as const) expect(follow(now, doing, false)).toBe(doing)
    const course = at('course')
    expect(follow(now, course, true)).toBe(course)
  })
  it('stays with the courses as long as nobody knows where they are', () => {
    const course = at('course')
    const unknown = view({ settings: [SPIN], changes: [change(['spin'], [])] })
    expect(follow(unknown, course, false)).toBe(course)
  })
  it('a time that counts down is no news', () => {
    const course = at('course')
    expect(follow(view({ changes: [change(['remaining'])] }), course, false)).toBe(course)
  })
  it('says so when only something without a name changed', () => {
    expect(isUnknown(view({ changes: [change([])] }), 'course')).toBe(true)
    expect(isUnknown(view({ changes: [change([], ['spin'])] }), 'course')).toBe(false)
    expect(isUnknown(view(), 'course')).toBe(false)
    // The course itself, whose place is still being looked for.
    expect(isUnknown(view({ settings: [], changes: [change([])] }), 'course')).toBe(false)
  })
  it('begins with the course, or with what Home Assistant can’t do without', () => {
    expect(first(view())).toEqual(at('course'))
    const done = { courses: { state: 'done' as const } }
    expect(first(view({ tasks: tasks(done) }))).toEqual(at('course'))
    expect(first(view({ tasks: tasks({ ...done, states: { needed: true } }) }))).toEqual(at('state'))
    expect(start(view({ settings: [COURSE] }), 'switches')).toEqual({ do: 'add' })
    expect(start(view(), 'times')).toEqual(at('remaining'))
  })
  it('goes on with what there is when its setting was deleted', () => {
    const spin = at('spin')
    expect(still(view(), spin)).toBe(spin)
    expect(still(view({ settings: [COURSE] }), spin)).toEqual(at('course'))
    // Those that are asked for first don't have to be there.
    expect(still(view({ settings: [] }), at('state'))).toEqual(at('state'))
  })
})

describe('the check round', () => {
  it('has every name from a similar model that nobody has checked, the courses first', () => {
    const spin = { ...SPIN, codes: [code('0x05', 'High'), code('0x06', 'None')] }
    const list = toCheck(view({ settings: [spin, COURSE] }))
    expect(list.map(({ code }) => code.label)).toEqual(['Heavy Duty', 'Bedding', 'High'])
  })
  it('never asks for an error, which nobody can set', () => {
    const error = { ...SPIN, key: 'error', title: 'Error' }
    expect(toCheck(view({ settings: [error] }))).toEqual([])
  })
  it('leaves out what someone passed over, and states that the machine hasn’t had', () => {
    expect(toCheck(view(), ['course 0x01']).map(({ code }) => code.label)).toEqual(['Bedding'])
  })
})

describe('two names for one code, and two codes with one name', () => {
  const said = (id: number, label: string) => ({ id, time: TIME, key: 'course', title: 'Course', label, fits: true })
  const answers = [said(3, 'Downloaded'), said(4, 'Towels')]
  it('a name that was only confirmed, or is from a file, is one of them, and comes first as long as it counts', () => {
    const normal = code('0x01', 'Normal', {
      now: true,
      checked: 'yes',
      answers: [3],
      rivals: [{ value: 'downloaded', label: 'Downloaded' }],
    })
    expect(sameCode({ ...COURSE, codes: [normal] }, answers)).toEqual([
      { value: 'normal', label: 'Normal', ids: [] },
      { value: 'downloaded', label: 'Downloaded', ids: [3] },
    ])
    expect(sameCode({ ...COURSE, codes: [{ ...normal, rivals: [] }] }, answers)).toEqual([])
  })
  it('one name at two codes is asked about where the machine is, or else below', () => {
    const twice = [{ value: 'normal', label: 'Normal', codes: ['0x05', '0x16'] }]
    const at = (now: string) => ({
      ...COURSE,
      codes: ['0x05', '0x16', '0x20'].map((c) => code(c, c === '0x20' ? 'Towels' : 'Normal', { now: c === now })),
      twice,
    })
    const there = twices(view({ settings: [at('0x16')] }), 'course')
    expect(there.here[0]).toMatchObject({ label: 'Normal', codes: [{ code: '0x05' }, { code: '0x16' }] })
    expect(there.rest).toEqual([])
    expect(twices(view({ settings: [at('0x20')] }), 'course')).toMatchObject({ here: [], rest: [{ label: 'Normal' }] })
    expect(twices(view({ settings: [at('0x16')] }), 'spin').rest).toHaveLength(1)
  })
})

describe('what is typed', () => {
  it('is a time as a display shows it', () => {
    expect(['1:05', '1h 5', '41', '41 min', '0:07', '1:75', 'Normal', ''].map(minutesOf)).toEqual([
      65,
      65,
      41,
      41,
      7,
      null,
      null,
      null,
    ])
  })
  it('is the name the integration has, or a new one', () => {
    expect(readValue('course', 'choice', ' heavy duty ')).toEqual({ value: 'heavy_duty', label: 'Heavy Duty' })
    expect(readValue('course', 'choice', 'Pet Bedding')).toEqual({ value: 'Pet Bedding', label: 'Pet Bedding' })
    expect(readValue('spin', 'choice', 'Heavy Duty')).toMatchObject({ value: 'Heavy Duty' })
    expect(readValue('state', 'state', 'washing')).toMatchObject({ value: 'washing' })
    expect(readValue('state', 'state', 'dancing')).toHaveProperty('problem')
    expect(readValue('course', 'choice', '  ')).toHaveProperty('problem')
    expect(readValue('extra_rinse', 'number', '2')).toMatchObject({ value: 2 })
    expect(readValue('extra_rinse', 'number', 'two')).toHaveProperty('problem')
  })
  it('gets the known names that go with it, those that are used already last', () => {
    expect(suggest('spe', wordsFor('course'))).toContain('Speed Wash')
    expect(suggest('', wordsFor('course'))).toEqual([])
    expect(suggest('b', ['Bedding', 'Jumbo', 'Bright Whites'], ['Bedding'])).toEqual([
      'Bright Whites',
      'Jumbo',
      'Bedding',
    ])
    expect(suggest('a', wordsFor('course')).length).toBeLessThanOrEqual(5)
  })
  it('is a setting the integration knows, and what kind it is', () => {
    expect(knownSetting('turbowash')).toMatchObject({ key: 'turbo_wash', what: 'switch' })
    expect(knownSetting('Soil level')).toMatchObject({ what: 'choice' })
    expect(knownSetting('Water Level')).toBeUndefined()
  })
})

describe('what to do next when it isn’t clear where a setting is', () => {
  const answer = (key: string, label: string) => ({ id: 1, time: TIME, key, title: key, label, fits: true })
  const spin = { ...SPIN, from: 'you' as const }
  const two = [answer('spin', 'High'), answer('spin', 'Low')]
  const place = { field: { at: 3 }, score: 1, fits: 2, against: [], shared: [] }
  it('another value, another course, or look through the answers', () => {
    expect(advice({ ...spin, certainty: 'none' }, [])).toMatch(/save each choice/)
    expect(advice({ ...spin, certainty: 'open', others: [place] }, two)).toMatch(/^2 places .* change Spin/)
    expect(advice({ ...spin, certainty: 'none' }, two)).toMatch(/One answer may be off/)
    expect(advice({ ...spin, certainty: 'none' }, two)).toMatch(/you can leave it out/)
    expect(advice({ ...spin, certainty: 'sure' }, two)).toBe('')
  })
  it('one place that fits only has to be confirmed, on the same course', () => {
    const text = advice({ ...spin, certainty: 'open', others: [] }, two)
    expect(text).toMatch(/found one place that fits\. Change Spin once more/)
    expect(text).not.toMatch(/1 places|another course/)
  })
  const courses = (n: number) =>
    ['Normal', 'Towels', 'Bedding', 'Jeans', 'Hand Wash', 'Sanitary', 'Allergiene', 'Rinse']
      .slice(0, n)
      .map((label) => answer('course', label))
  it('the course takes five to eight names, and it shows how many there are', () => {
    const course = { ...COURSE, certainty: 'open' as const, others: [place, place] }
    expect(advice({ ...course, certainty: 'none' }, [])).toMatch(/after about five to eight of them\.$/)
    expect(advice(course, courses(2))).toMatch(/You’ve named 2 so far\.$/)
    expect(advice(course, courses(4), ['remaining'])).toMatch(/You’ve named 4 so far\..* enter the time/)
    // Every course has been named, and it's still open.
    expect(advice(course, courses(8))).toMatch(/If your dial has no more, change the temperature or the spin/)
    expect(advice(course, courses(8))).not.toMatch(/places/)
  })
  it('never says to leave out what Home Assistant can’t do without, and has a way on for it', () => {
    const times = ['1:05', '0:41', '2:10'].map((label) => answer('remaining', label))
    const states = ['Washing', 'Rinsing', 'Spinning'].map((label) => answer('state', label))
    const lost = view({ settings: [], answers: [...times, ...states], needs: ['state', 'remaining'] })
    expect(stuck(lost)).toEqual(['state', 'remaining'])
    for (const key of ['state', 'remaining'])
      for (const n of [1, 2, 3, 6]) {
        const text = advice(settingOf(lost, key), key === 'state' ? states.slice(0, n) : times.slice(0, n), lost.needs)
        expect(text, `${key} ${n}`).not.toMatch(/leave it out/)
        if (n > 2) expect(text).toMatch(/Everything you entered is kept.*Share it with others/)
      }
    // With one or two answers it may still be found.
    expect(stuck({ ...lost, answers: [...times.slice(0, 2), ...states.slice(0, 1)] })).toEqual([])
    expect(stuck({ ...lost, needs: [] })).toEqual([])
  })
})

describe('the page', () => {
  let show: (codes: Partial<NonNullable<State['codes']>>) => string
  beforeAll(async () => {
    vi.stubGlobal('location', { hash: '#key', search: '', pathname: '/' })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    // By a path that the compiler of the server's side doesn't follow: that has no JSX.
    const ui = join(import.meta.dirname, '../ui')
    const page = await import(/* @vite-ignore */ `${ui}/screens/codes.tsx`)
    const { SetupContext } = await import(/* @vite-ignore */ `${ui}/setup.ts`)
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    show = (codes) => {
      const all = {
        id: 'x',
        name: 'Washer',
        type: 'washer',
        model: 'T1889EFHUW',
        known: 'similar',
        like: 'F3P2CYUBE__',
        heard: true,
        fits: true,
        view: view(),
        offer: { ready: true, missing: [], checked: 1, unchecked: 2 },
        trouble: null,
        round: 0,
        ...codes,
      }
      const state = { job: null, error: null, machines: [], codes: all }
      const html = renderToStaticMarkup(createElement(SetupContext, { value: state }, createElement(page.Codes)))
      return html.replace(/<option.*?<\/option>/g, '')
    }
  }, 30_000)
  const words = (html: string) =>
    html
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/\s+/g, ' ')

  it('has what the machine shows first, and one button if that is right', () => {
    const text = words(show({}))
    expect(text.indexOf('Heavy Duty')).toBeGreaterThan(0)
    expect(text.indexOf('Heavy Duty')).toBeLessThan(text.indexOf('What is left to do'))
    expect(text).toContain('This is from a similar model, and nobody has checked it on yours.')
    expect(text).toContain('That’s right')
  })
  it('asks for a name if the code has none', () => {
    const course = { ...COURSE, value: '', code: '0x30', codes: [code('0x30', '', { now: true, seen: true })] }
    const text = words(show({ view: view({ settings: [course] }) }))
    expect(text).toContain('No name yet')
    expect(text).toContain('Code 0x30')
    expect(text).not.toContain('That’s right')
  })
  it('asks for the time too as long as Home Assistant needs it', () => {
    const text = words(show({ known: 'no', view: view({ settings: [], needs: ['state', 'remaining'] }) }))
    expect(text).toContain('Which course is the dial on?')
    expect(text).toContain('Time on the display')
  })
  it('shows which answer doesn’t fit, to correct or delete it', () => {
    const answers = [{ id: 7, time: TIME, key: 'course', title: 'Course', label: 'Normal', fits: false }]
    const html = show({ view: view({ answers }) })
    expect(words(html)).toContain('One answer doesn’t fit the others')
    expect(html).toContain('aria-label="Correct Course: Normal"')
    expect(html).toContain('aria-label="Delete Course: Normal"')
    expect(words(show({}))).not.toContain('doesn’t fit the others')
  })
  it('has Undo as soon as there is something to undo', () => {
    expect(words(show({ view: view({ canUndo: true }) }))).toContain('Undo')
    expect(words(show({}))).not.toContain('Undo')
  })
  it('says what to do before the file can be shared, and what it leaves out', () => {
    const text = words(
      show({ offer: { ready: false, missing: ['Name the courses on the dial.'], checked: 1, unchecked: 2 } }),
    )
    expect(text).toContain('Name the courses on the dial.')
    expect(text).toContain('Nobody has checked 2 more on your machine. The file leaves them out')
  })
  it('says why something hasn’t reached Home Assistant', () => {
    const text = 'Home Assistant doesn’t answer.'
    expect(words(show({ trouble: { kind: 'offline', text } }))).toContain(text)
  })
  it('has the button for what someone has to decide, above everything else', () => {
    const page = (kind: 'file' | 'listed' | 'app-old' | 'old') => words(show({ trouble: { kind, text: 'Why.' } }))
    expect(page('file')).toContain('Replace that file')
    expect(page('listed')).toContain('Use the new file')
    for (const kind of ['file', 'listed', 'old'] as const)
      expect(page(kind).indexOf('Why.')).toBeLessThan(page(kind).indexOf('Heavy Duty'))
    expect(page('app-old')).toContain('This setup app has to be updated first')
    // It would only ask for what LG Laundry knows already.
    expect(page('app-old')).not.toContain('What is left to do')
    expect(page('app-old')).not.toContain('Turn the dial')
    expect(page('old')).toContain('LG Laundry has to be updated first')
  })
  it('asks which name of a code is right, and which code of a name', () => {
    const normal = (c: string, more = {}) => code(c, 'Normal', { seen: true, from: 'you', ...more })
    const rivals = [{ value: 'downloaded', label: 'Downloaded' }]
    const one = { ...COURSE, value: 'Normal', code: '0x05', codes: [normal('0x05', { now: true, rivals })] }
    const text = words(show({ view: view({ settings: [one] }) }))
    expect(text).toContain('for Normal and Downloaded. Which one is right?')
    expect(text).toMatch(/Only Normal .*Only Downloaded .*Both/)
    const twice = [{ value: 'normal', label: 'Normal', codes: ['0x05', '0x16'] }]
    const two = { ...COURSE, codes: [normal('0x05'), normal('0x16'), code('0x01', 'Towels', { now: true })], twice }
    const html = show({ view: view({ settings: [two] }) })
    expect(words(html)).toContain('Course has two codes with the name Normal.')
    expect(html).toContain('aria-label="Only this one is Normal: 0x05"')
    expect(html).toContain('aria-label="Correct Normal, 0x16"')
    expect(words(html)).toContain('Both are right')
  })
  it('has a way for a machine that can’t be finished', () => {
    const answers = ['1:05', '0:41', '2:10'].map((label, id) => ({
      id,
      time: TIME,
      key: 'remaining',
      title: 'Time remaining',
      label,
      fits: true,
    }))
    const offer = { ready: false, missing: ['Enter the time on the display.'], checked: 9, unchecked: 0 }
    const html = show({ known: 'no', offer, view: view({ settings: [], answers, needs: ['remaining'] }) })
    expect(words(html)).toContain('This page can’t read how your machine reports the time that is left')
    expect(words(html)).not.toContain('Enter the time on the display.')
    expect(html).toMatch(/<button type="submit" aria-busy="false"[^>]*>Make the file/)
  })
  it('works before the machine has said which model it is', () => {
    const page = words(show({ model: '', known: 'no', view: view({ settings: [] }) }))
    expect(page).toContain('hasn’t said which model it is')
    expect(page).toContain('doesn’t know this model yet')
  })
  it('every field and button has a name', () => {
    const html = show({ view: view({ canUndo: true }) })
    for (const [, id] of html.matchAll(/<(?:input|select)[^>]* id="([^"]+)"/g)) expect(html).toContain(`for="${id}"`)
    for (const [button] of html.matchAll(/<button.*?<\/button>/g))
      expect(words(button).trim() || button.match(/aria-label="[^"]+"/)?.[0], button).toBeTruthy()
  })
})
