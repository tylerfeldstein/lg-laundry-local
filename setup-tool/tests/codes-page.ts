// The page with a machine's codes in a real browser, next to the machine of pretend.ts: what gets lost when someone types fast,
// presses twice, loads the page again, or has no mouse. It needs Google Chrome (CHROME=/path/to/chrome for another place), so
// it isn't among the tests that run by themselves:
//
//     node tests/codes-page.ts              all of it, in five minutes
//     node tests/codes-page.ts focus        only those with this in their name
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const { chrome } = await import(`${join(import.meta.dirname, '../../dev/chrome.mjs')}`)
const KEY = 'pretend'
let port = Number(process.env.PORT) || 5440

/** In the page: what a person looks for, by the words on it. */
const HELPERS = `
  window.wait = (ms) => new Promise((r) => setTimeout(r, ms))
  window.until = async (find, what) => {
    for (let i = 0; i < 160; i++) { const x = find(); if (x) return x; await wait(50) }
    throw new Error('never saw ' + what + ' in: ' + document.querySelector('main')?.innerText.slice(0, 1500))
  }
  window.nameOf = (e) => (e.getAttribute('aria-label') ?? e.textContent).trim()
  window.button = (name) => until(() => [...document.querySelectorAll('main button, main summary, main a')]
    .find((e) => nameOf(e).startsWith(name) && !e.disabled && e.checkVisibility()), name)
  window.field = (name) => until(() => [...document.querySelectorAll('main label')].find((e) => e.textContent.trim() === name)?.control, name)
  window.now = () => {
    const e = document.activeElement
    return e === document.body ? 'nothing' : e.tagName.toLowerCase() + ' ' + (e.labels?.[0]?.textContent ?? nameOf(e)).trim().slice(0, 70)
  }
  window.panel = () => document.querySelector('main h2')?.parentElement.parentElement.innerText.replace(/\\s*\\n+\\s*/g, ' | ')
  window.codes = () => new Promise((done) => {
    const all = new EventSource('/api/state?key=${KEY}')
    all.onmessage = ({ data }) => { all.close(); done(JSON.parse(data).codes) }
  })
`
type Size = { width?: number; height?: number; dark?: boolean; touch?: boolean }

/** A setup with one machine, open at its codes. */
export async function open(pretend: string, size: Size = {}) {
  const { width = 1200, height = 900, dark = false, touch = false } = size
  const at = port++
  const machine = at + 10
  const folder = mkdtempSync(join(tmpdir(), 'laundry-page-'))
  const server = spawn(process.execPath, [join(import.meta.dirname, 'pretend.ts'), '--dev'], {
    env: {
      ...process.env,
      PRETEND: `ready,still,${pretend}`,
      THINQ_PORT: `${at}`,
      PANEL_PORT: `${machine}`,
      THINQ_KEY: KEY,
      THINQ_NO_BROWSER: '1',
      THINQ_CAPTURES_DIR: folder,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  for (const from of [server.stdout, server.stderr]) from.on('data', (text) => (log += text))
  const browser = await chrome()
  const end = async () => {
    process.off('SIGTERM', end)
    server.kill()
    await browser.close()
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
  // Neither of them ends with this one.
  process.once('SIGTERM', end)
  try {
    const home = `http://127.0.0.1:${at}`
    for (let i = 0; i < 300 && server.exitCode === null && !(await fetch(home).catch(() => null)); i++) await sleep(100)
    if (!log.includes(`:${at}/`)) throw new Error(`The setup didn’t start: ${log}`)
    const post = async (job: string, input: object = {}) => {
      const headers = { 'x-key': KEY, 'Content-Type': 'application/json' }
      const said = await fetch(`${home}/api/${job}`, { method: 'POST', headers, body: JSON.stringify(input) })
      return (await said.json()) as { go?: string; message?: string }
    }
    /** Once nothing runs any more. */
    const job = async (name: string, input: object = {}) => {
      for (let i = 0; i < 100; i++) {
        const { message } = await post(name, input)
        if (!message) return
        if (!message.startsWith('Something else')) throw new Error(`${name}: ${message}`)
        await sleep(100)
      }
      throw new Error(`${name} didn’t start: ${log}`)
    }
    const { go = '' } = await post('sign-in', { url: 'http://192.168.1.20:8123' })
    await fetch(go, { redirect: 'manual' })
    await job('connection', { own: '192.168.1.20', front: '192.168.1.20', brokerAddress: '' })
    await job('check')
    await job('look')

    const { targetId } = await browser.send(undefined, 'Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await browser.send(undefined, 'Target.attachToTarget', { targetId, flatten: true })
    const send = (method: string, params: object = {}) => browser.send(sessionId, method, params)
    await send('Page.enable')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await send('Page.addScriptToEvaluateOnNewDocument', { source: HELPERS })
    const mode = (on: boolean) =>
      send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-color-scheme', value: on ? 'dark' : 'light' },
        ],
      })
    const resize = (width: number, height: number, mobile: boolean) =>
      send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
    await mode(dark)
    await resize(width, height, touch)
    if (touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true })

    const run = async (code: string) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => { ${code} })()`,
      })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description)
      return result.value
    }
    const KEYS: Record<string, number> = { Tab: 9, Enter: 13, Escape: 27, ArrowDown: 40, ' ': 32 }
    const key = async (name: string) => {
      const text = { Enter: '\r', ' ': ' ' }[name]
      const of = { key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: KEYS[name] }
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...of, ...(text && { text }) })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...of })
    }
    const type = async (text: string) => {
      for (const c of text) await send('Input.dispatchKeyEvent', { type: 'char', key: c, text: c })
    }
    /** With the pointer, as often as `times`, as fast as a double click. */
    const click = async (name: string, times = 1) => {
      const [x, y] = await run(`const b = await button(${JSON.stringify(name)}); b.scrollIntoView({ block: 'center' })
        await wait(30); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`)
      for (let clickCount = 1; clickCount <= times; clickCount++)
        for (const type of ['mousePressed', 'mouseReleased'])
          await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount })
    }
    /** With the keyboard. Returns where the focus is once the page has changed. */
    const press = async (name: string, after = 1200): Promise<string> => {
      await run(`(await button(${JSON.stringify(name)})).focus()`)
      await key('Enter')
      await sleep(after)
      return run('return now()')
    }
    const load = async () => {
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${home}/?step=machines#${KEY}` })
      await sleep(300)
    }
    const dial = async (what: string, of = '') => {
      const go = () => fetch(`http://127.0.0.1:${machine}/press/${what}/${of}`, { method: 'POST' })
      return (await (await go()).json()) as { course: string; time: string }
    }
    const picture = async (file: string) => {
      const clip = await run(
        'return { x: 0, y: 0, width: innerWidth, height: Math.min(9000, document.documentElement.scrollHeight), scale: 1 }',
      )
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip })
      writeFileSync(file, Buffer.from(data, 'base64'))
    }
    await load()
    await run(
      `(await button('Check the codes of Washer')).focus(); (await button('Check the codes of Washer')).click()
       await until(() => document.querySelector('main h1')?.textContent.includes('reports') &&
         (document.querySelector('main h2') || /Waiting for|has to be updated/.test(document.body.innerText)), 'the codes')`,
    )
    await sleep(300)
    const enter = async (name: string) => {
      await run(`(await field('Name on the machine')).focus()`)
      await type(name)
      await key('Enter')
    }
    /** Until all of it is saved. */
    const sees = (text: string) =>
      run(`await until(() => panel().includes(${JSON.stringify(text)}), ${JSON.stringify(text)})`)
    const saved = () =>
      run(`await wait(100); await until(() => !document.body.innerText.includes('Saving…'), 'it saved')`)
    return {
      ...{ run, key, type, click, press, load, dial, picture, enter, sees, saved, mode, resize, send, end, post },
      log: () => log,
      codes: () => run('return codes()'),
      panel: (): Promise<string> => run('return panel()'),
      text: (): Promise<string> => run('return document.querySelector("main").innerText'),
      now: (): Promise<string> => run('return now()'),
    }
  } catch (e) {
    const ended = server.exitCode ?? server.signalCode
    await end()
    const why = ended === null ? '' : ` The setup ended (${ended}).`
    throw new Error(`The page couldn’t be opened.${why} It said: ${log.slice(-2000)}`, { cause: e })
  }
}
type Page = Awaited<ReturnType<typeof open>>

const tests: [name: string, pretend: string, test: (p: Page) => Promise<void>, size?: Size][] = []
const test = (name: string, pretend: string, what: (p: Page) => Promise<void>, size?: Size) =>
  tests.push([name, pretend, what, size])
const names = (codes: { view: { settings: { key: string; codes: { code: string; label: string }[] }[] } }) =>
  codes.view.settings.find((s) => s.key === 'course')?.codes ?? []

test('a second click on Save doesn’t confirm the old name', 'new-model', async (p) => {
  const before = names(await p.codes())
  await p.run(`(await field('Name on the machine')).focus()`)
  await p.type('Jeans')
  await p.click('Save', 2)
  await p.saved()
  await sleep(700)
  assert.doesNotMatch(await p.text(), /is right\.|Enter the name as/)
  assert.doesNotMatch(await p.panel(), /You checked it/)
  const now = names(await p.codes()).filter((c) => !before.some((o) => o.code === c.code && o.label === c.label))
  assert.deepEqual(
    now.map((c) => c.label),
    ['Jeans'],
  )
  // Much later, it does what it says.
  await p.dial('next')
  await sleep(1500)
  await p.click('That’s right', 2)
  await p.saved()
  assert.match(await p.panel(), /You checked it on the machine/)
})

test('a reload keeps what was typed and what waits to be saved', 'unreadable', async (p) => {
  await p.enter('One')
  await p.enter('Two')
  await p.type('My new')
  await p.load()
  await p.run(
    `await until(() => document.querySelector('main h1')?.textContent.includes('reports') &&
         (document.querySelector('main h2') || /Waiting for|has to be updated/.test(document.body.innerText)), 'the codes')`,
  )
  assert.equal(await p.run(`return (await field('Name on the machine')).value`), 'My new')
  await p.saved()
  const { view } = await p.codes()
  const said = view.answers.map((a: { label: string }) => a.label)
  // Both are about the same position of the dial, which is asked about, but neither is gone.
  assert.deepEqual(said.sort(), ['One', 'Two'])
})

test(
  'the check round keeps a correction when the dial is turned, and saves it where it belongs',
  'new-model',
  async (p) => {
    await p.press('Start the check round')
    const [first] = names(await p.codes())
    await p.press('No')
    await p.type('Delic')
    await p.dial('next')
    await p.sees('The machine shows something else now')
    assert.match(await p.now(), /^input Name on the machine/)
    assert.equal(await p.run('return document.activeElement.value'), 'Delic')

    await p.type('ious')
    await p.key('Enter')
    await p.saved()
    const codes = await p.codes()
    const course = codes.view.settings.find((s: { key: string }) => s.key === 'course')
    const wrong = course.codes.find((c: { label: string }) => c.label === 'Delicious')
    assert.equal(wrong.checked, 'yes')
    assert.equal(names(codes).filter((c) => c.label === 'Delicious').length, 1)
    assert.ok(first)
  },
)

test('what the machine doesn’t have is gone after a reload, and Undo brings it back', 'new-model', async (p) => {
  await p.press('Start the check round')
  const asked = /Turn to ([^|]+?) \|/.exec(await p.panel())?.[1] ?? ''
  assert.ok(asked)
  await p.press(`My machine doesn’t have ${asked}`)
  await p.saved()
  await p.load()
  await p.run(
    `await until(() => document.querySelector('main h1')?.textContent.includes('reports') &&
         (document.querySelector('main h2') || /Waiting for|has to be updated/.test(document.body.innerText)), 'the codes')`,
  )
  assert.equal(names(await p.codes()).filter((c) => c.label === asked).length, 0)
  assert.doesNotMatch(await p.panel(), new RegExp(`Turn to ${asked}`))
  await p.press('Undo')
  await p.saved()
  assert.equal(names(await p.codes()).filter((c) => c.label === asked).length, 1)
})

test('the focus stays near what was pressed', 'unreadable', async (p) => {
  for (const name of ['One', 'Two', 'Three']) {
    await p.enter(name)
    await p.saved()
    await p.dial('next')
    await sleep(1200)
  }
  await p.run(`document.querySelector('main h1').focus()`)
  const near = async (name: string, where: RegExp) => assert.match(await p.press(name), where, `after ${name}`)
  await near('Leave it out: Buttons', /^button Do it after all: Buttons/)
  await near('Do it after all: Buttons', /^button Go through the buttons/)
  await near('Your answers', /^summary Your answers/)
  await near('Correct Course: Two', /^input What did the machine show/)
  await near('Cancel', /^button Correct Course: Two/)
  await near('Delete Course: Two', /^button Correct Course: One/)
  await near('Start over', /^summary Start over/)
  await near('Delete what I entered', /^button (Delete all of it|Keep it)/)
  await near('Keep it', /^button Delete what I entered/)
  await near('Undo', /^button Undo/)
})

test(
  'the focus is at the title when the page opens and closes on a phone',
  'new-model',
  async (p) => {
    assert.match(await p.now(), /^h1 What Washer reports/)
    assert.match(await p.press('Back to my machines'), /^h1 Washer is connected/)
  },
  { width: 375, height: 700, touch: true },
)

test('nothing is left on the page of what was deleted', 'new-model', async (p) => {
  await p.click('Add a setting')
  await p.run(`(await field('Name of the setting')).focus()`)
  await p.type('Smoothing')
  await p.key('Enter')
  await sleep(300)
  await p.run(
    `[...document.querySelectorAll('main label')].find((e) => e.textContent.startsWith('It has several')).click()`,
  )
  await p.click('Continue')
  await p.saved()
  assert.match(await p.panel(), /^Smoothing/)
  await p.press('Start over')
  await p.press('Delete what I entered')
  await p.press('Delete all of it', 2500)
  assert.doesNotMatch(await p.text(), /Smoothing/)
  assert.match(await p.text(), /Everything that you entered is deleted\./)
  assert.match(await p.panel(), /^Course/)
  assert.notEqual(await p.now(), 'nothing')
})

test(
  'the steps for sharing come before the text of the file',
  'new-model',
  async (p) => {
    for (let i = 0; i < 3; i++) {
      await p.click('That’s right')
      await p.saved()
      await p.dial('next')
      await sleep(900)
    }
    await p.run(`(await field('Model on the sticker')).focus()`)
    await p.type('WM8900HBA')
    await p.key('Enter')
    await p.run(
      `await until(() => document.querySelector('main h3')?.ownerDocument.body.innerText.includes('Offer the file'), 'the steps')`,
    )
    await p.press('See what is in the file')
    const [title, first, text] = await p.run(`const y = (e) => e.getBoundingClientRect().y + scrollY
    const title = [...document.querySelectorAll('main h3')].find((e) => e.textContent.includes('Offer the file'))
    return [y(title), y(title.closest('div.gap-5').querySelector('ol a, ol button')), document.querySelector('main pre').clientHeight]`)
    assert.ok(first - title < 700, `${first - title} px to the first button`)
    assert.ok(text < 400, `${text} px of text`)
  },
  { width: 375, height: 700, touch: true },
)

/** Turns the dial until the machine shows this. */
const turnTo = async (p: Page, course: string) => {
  let now = await p.dial('next')
  for (let i = 0; i < 20 && now.course !== course; i++) now = await p.dial('next')
  assert.equal(now.course, course)
  await sleep(2200)
}
type Code = { code: string; label: string; checked: string | null; rivals: unknown[] }
const courses = async (p: Page): Promise<{ codes: Code[]; twice: unknown[] }> =>
  (await p.codes()).view.settings.find((s: { key: string }) => s.key === 'course')

test('Downloaded with the code of Normal is asked about, and doesn’t replace what was checked', 'twins', async (p) => {
  await turnTo(p, 'Normal')
  await p.click('That’s right')
  await p.saved()
  await turnTo(p, 'Downloaded')
  await p.enter('Downloaded')
  await p.saved()
  await p.sees('for Normal and Downloaded. Which one is right?')
  assert.match(await p.panel(), /^Course \| Normal/)
  await p.press('Only Normal')
  await p.saved()
  const there = (await courses(p)).codes.filter((c) => c.code === '0x2E')
  assert.deepEqual(
    there.map((c) => [c.label, c.rivals.length]),
    [['Normal', 0]],
  )
  assert.doesNotMatch(await p.text(), /Which one is right|doesn’t fit/)
  await p.enter('Downloaded')
  await p.saved()
  await p.sees('Which one is right?')
  await p.press('Only Downloaded')
  await p.saved()
  assert.match(await p.panel(), /^Course \| Downloaded/)
  assert.doesNotMatch(await p.text(), /Which one is right|doesn’t fit/)
})

test('one name at two positions is asked about, and each way out settles it', 'new-model', async (p) => {
  await turnTo(p, 'Normal')
  await p.enter('Normal')
  await p.saved()
  await turnTo(p, 'Heavy Duty')
  await p.enter('Normal')
  await p.saved()
  await p.sees('Course has two codes with the name Normal.')
  await p.press('Both are right')
  await p.saved()
  assert.equal((await courses(p)).twice.length, 0)
  // One of them was the similar model's name for it, so that one counted as checked already.
  await p.press('Undo')
  await p.saved()
  await p.sees('Course has two codes with the name Normal.')
  await p.press('Only this one is Normal: 0x2E')
  await p.saved()
  const { codes, twice } = await courses(p)
  assert.equal(twice.length, 0)
  assert.deepEqual(
    codes.filter((c) => c.label === 'Normal').map((c) => c.code),
    ['0x2E'],
  )
  assert.doesNotMatch(await p.text(), /doesn’t fit/)
})

test('a name belongs to the course that was there when Enter was pressed', 'new-model', async (p) => {
  await turnTo(p, 'Normal')
  // The similar model has all of them, with the same codes.
  const real = new Map(names(await p.codes()).map((c) => [`My ${c.label}`, c.code]))
  let now = 'Normal'
  for (let i = 0; i < 5; i++) {
    await p.enter(`My ${now}`)
    await sleep(300)
    now = (await p.dial('next')).course
    await sleep(2200)
  }
  await p.saved()
  const named = names(await p.codes()).filter((c) => c.label.startsWith('My '))
  for (const c of named) assert.equal(c.code, real.get(c.label), c.label)
  // One that couldn't be told may have been asked for again.
  assert.equal(named.length, 5)
})

test('the user’s own file is only replaced when they say so', 'broken-file', async (p) => {
  await p.enter('Night')
  await p.saved()
  await p.click('Only Night')
  await p.saved()
  await sleep(2500)
  assert.match(await p.text(), /can’t use the model file that you have there/)
  assert.equal((await p.codes()).view.saved, false)
  await p.press('Replace that file', 3500)
  assert.equal((await p.codes()).trouble, null)
  assert.equal((await p.codes()).view.saved, true)
  assert.notEqual(await p.now(), 'nothing')
})

test('the new file for a model is taken with one button, and keeps the names someone gave', 'now-listed', async (p) => {
  await p.press('Use the new file', 3500)
  const { trouble, view, known } = await p.codes()
  assert.equal(trouble, null, JSON.stringify(trouble))
  const spin = view.settings.find((s: { key: string }) => s.key === 'spin')
  assert.equal(spin.from, 'model')
  assert.ok(known)
  assert.ok((await courses(p)).codes.some((c) => c.label === 'Everyday'))
})

if (import.meta.main) {
  const wanted = process.argv[2] ?? ''
  let failed = 0
  for (const [name, pretend, what, size] of tests.filter(([name]) => name.includes(wanted))) {
    const p = await open(pretend, size)
    try {
      await what(p)
      process.stdout.write(`ok      ${name}\n`)
    } catch (e) {
      failed++
      process.stdout.write(`FAILED  ${name}\n${(e as Error).stack}\n${await p.panel().catch(() => '')}\n`)
    } finally {
      await p.end()
    }
  }
  process.exitCode = failed ? 1 : 0
}
