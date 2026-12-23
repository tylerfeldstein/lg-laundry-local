// One question in the terminal. The answer to a hidden one isn't shown, and a private one doesn't go in the log file.
import { note } from './transcript.ts'

// What was typed after the first line of a paste waits here for the next question.
let waiting = ''

export async function prompt(question: string, kind: 'plain' | 'private' | 'hidden' = 'plain'): Promise<string> {
  const hidden = kind === 'hidden'
  process.stdout.write(question)
  const stdin = process.stdin
  const raw = hidden && stdin.isTTY
  if (raw) stdin.setRawMode(true)
  const answer = await new Promise<string>((resolve, reject) => {
    let value = ''
    const stop = () => {
      stdin.off('data', onData)
      stdin.off('end', onEnd)
      if (raw) stdin.setRawMode(false)
      stdin.pause()
    }
    const onEnd = () => {
      stop()
      reject(new Error('there is nobody to answer: run this in a terminal'))
    }
    const take = (text: string) => {
      for (const [i, ch] of [...text].entries()) {
        if (ch === '\n' || ch === '\r') {
          waiting = [...text]
            .slice(i + 1)
            .join('')
            .replace(/^\n/, '')
          stop()
          if (raw) process.stdout.write('\n')
          resolve(value)
          return true
        }
        if (ch === '\u0003') {
          stop()
          process.exit(130)
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1)
        else value += ch
      }
      return false
    }
    const onData = (buf: Buffer) => void take(buf.toString('utf8'))
    const before = waiting
    waiting = ''
    if (before && take(before)) return
    stdin.resume()
    stdin.on('data', onData)
    stdin.on('end', onEnd)
  })
  note('answer', kind === 'plain' ? answer : `(${kind})`, question.trim())
  return answer
}
