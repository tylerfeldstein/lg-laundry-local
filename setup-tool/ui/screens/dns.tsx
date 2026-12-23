import { useState } from 'react'
import type { Go } from '../app.tsx'
import { rows } from '../checks.ts'
import {
  Actions,
  Button,
  Choices,
  More,
  Notice,
  Rows,
  Screen,
  Section,
  Snippet,
  Steps,
  TextField,
  Values,
} from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { NAMES, systemTiles, whereToAdd } from '../dns-guides.tsx'
import { type System, settings } from '../dns-settings.ts'
import { useAtOnce, useJob, useSetup } from '../setup.ts'

export function Dns({ go }: { go: Go }) {
  const { records, dnsServers, dnsAnswers, checks, checked, doing, error } = useSetup()
  const look = useJob('dns-servers')
  const add = useJob('record')
  const check = useJob('check')
  const [system, setSystem] = useState<System | null>(null)
  const [again, setAgain] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [server, setServer] = useState('')
  useAtOnce('dns-servers', dnsServers === null)

  const found = dnsServers?.find((s) => s.kind === system)
  const byApp = system === 'adguard' || system === 'pihole'
  const address = url ?? found?.url ?? ''
  const paste =
    system &&
    settings(
      system,
      records.filter((r) => r.address),
    )
  const noLifetime = error?.help === 'ttl' && !add.busy && !check.busy
  const busy = add.busy || check.busy
  const started = checks.some((c) => c.state !== 'waiting')
  const values = records
    .filter((r) => r.address)
    .flatMap((r) => [
      { name: 'Name', value: r.name },
      { name: 'Address', value: r.address },
    ])

  const status = (busy || started) && (
    <div className="grid gap-3">
      <Rows rows={rows(checks)} />
      {busy && <p className="text-small text-ink-soft">{doing}…</p>}
    </div>
  )

  if (checked && !again)
    return (
      <Screen
        title="The name leads home"
        lead="This computer now finds your Home Assistant where your machines look for LG."
      >
        {status}
        <Actions main>
          <Button kind="main" onClick={() => go('machines')}>
            Continue
          </Button>
          <Button kind="quiet" busy={check.busy} onClick={() => check.start()}>
            Check again
          </Button>
          <Button kind="quiet" onClick={() => setAgain(true)}>
            Change the record or the DNS server
          </Button>
        </Actions>
        <More title="Will the machines use the same DNS server?">
          <p>
            They ask the one that your router’s DHCP gives them. That is the same as this computer’s if both are on the
            same network, and no other DNS server is set by hand here. If your router hands out a second DNS server, it
            needs the record too.
          </p>
        </More>
        <More title="I have other LG appliances">
          <p>
            This record sends them to Home Assistant too, and the ThinQ app while your phone is on this Wi-Fi. When the
            setup is done, limit the record to the washer and dryer with your DNS server’s rules for single clients.
          </p>
        </More>
      </Screen>
    )

  return (
    <Screen
      title={again ? 'Add the record somewhere else' : 'Send the machines home'}
      lead="An LG machine always asks for common.lgthinq.com. One record in your DNS server makes that name lead to your Home Assistant, only inside your network."
    >
      {status}
      <Failure of={['record', 'check', 'dns-servers']} problem={add.problem || check.problem} />
      {noLifetime && (
        <Actions>
          <Button busy={check.busy} onClick={() => check.start({ server })}>
            Check again
          </Button>
          <Button kind="quiet" onClick={() => check.start({ server, anyTtl: true })}>
            Go on without a lifetime
          </Button>
        </Actions>
      )}
      {dnsAnswers.length > 0 && !busy && (
        <Rows
          rows={dnsAnswers.map((a) => ({
            state: a.address && a.address === records[0]?.address ? ('ok' as const) : ('failed' as const),
            name: `DNS server ${a.server}`,
            about: !a.answers ? 'Doesn’t answer' : a.address ? `Says ${a.address}` : 'Has no record',
          }))}
        />
      )}
      {look.busy || dnsServers === null ? (
        <Rows rows={[{ state: 'running', name: 'Looking for your DNS server…' }]} />
      ) : (
        <Choices
          tiles
          label="What handles DNS in your network?"
          hint={
            dnsServers.length > 0
              ? `Your network’s DNS server is at ${dnsServers.map((s) => (s.kind === 'other' ? s.address : `${s.address}, and looks like ${NAMES[s.kind]}`)).join(', and another at ')}. It can run on any computer in your network, or on your router.`
              : 'No DNS server was found from here. It can run on any computer in your network, or on your router.'
          }
          value={system}
          onPick={(s) => {
            setSystem(s)
            setUrl(null)
          }}
          options={systemTiles(dnsServers)}
        />
      )}

      {system && byApp && (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void add.start({ kind: system, url: address, user, password }).then((a) => a.ok && setAgain(false))
          }}
        >
          <TextField
            label={`Address of ${NAMES[system]}`}
            hint={
              found?.url && url === null
                ? 'Found on your network. Change it if yours is another one.'
                : 'The page you manage it on, such as http://192.168.1.2'
            }
            code
            required
            inputMode="url"
            value={address}
            onChange={(e) => setUrl(e.target.value)}
          />
          {system === 'adguard' && (
            <TextField label="User name" required value={user} onChange={(e) => setUser(e.target.value)} />
          )}
          <TextField
            label="Password"
            secret
            required
            hint={
              system === 'pihole'
                ? 'With two-factor sign-in, use an app password. It goes only to your Pi-hole and isn’t saved.'
                : 'It goes only to your AdGuard Home and isn’t saved.'
            }
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Actions>
            <Button kind="main" type="submit" busy={add.busy} disabled={add.blocked}>
              Add the record
            </Button>
          </Actions>
        </form>
      )}

      {system && (
        <Section
          title={
            byApp
              ? 'Or add it yourself'
              : `In ${system === 'other' ? 'your DNS server' : system === 'none' ? 'your home' : NAMES[system]}`
          }
        >
          <Steps>
            {whereToAdd(system, records).map((step, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the steps of one system never change places
              <li key={i}>{step}</li>
            ))}
          </Steps>
          {paste ? <Snippet {...paste} /> : system !== 'none' && <Values rows={values} />}
        </Section>
      )}
      {system !== 'none' && (
        <Actions main>
          <Button
            kind={system && !byApp ? 'main' : 'plain'}
            busy={check.busy}
            disabled={check.blocked}
            onClick={async () => {
              if ((await check.start({ server })).ok) setAgain(false)
            }}
          >
            {system ? 'Check the record' : 'I have the record already, check it'}
          </Button>
          {again && (
            <Button kind="quiet" onClick={() => setAgain(false)}>
              Leave it as it is
            </Button>
          )}
        </Actions>
      )}

      <More title="The machines will use another DNS server than the one found here">
        <p>
          Enter its address. If the check fails, the setup asks that server too, and tells you which of them is missing
          the record.
        </p>
        <TextField
          label="Address of that DNS server"
          code
          inputMode="decimal"
          value={server}
          onChange={(e) => setServer(e.target.value.trim())}
        />
      </More>
      <Notice title="Only this name changes">
        <p>Everything else in your network keeps working as before. Take the record out to go back to LG.</p>
      </Notice>
    </Screen>
  )
}
