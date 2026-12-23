import { useState } from 'react'
import type { Go } from '../app.tsx'
import { rows } from '../checks.ts'
import {
  Actions,
  Button,
  Choices,
  Fields,
  Form,
  Help,
  More,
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
        title="The DNS record works"
        lead="From this computer, common.lgthinq.com now leads to your Home Assistant, and everything a machine needs answers there."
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
        <Help>
          <More title="Will the machines use the same DNS server?">
            <p>
              They use whatever your router’s DHCP hands out. If this computer is on the same network and you haven’t
              set a DNS server by hand, they get the same one. If your router hands out a second DNS server, add the
              record there as well.
            </p>
          </More>
          <More title="I have other LG appliances">
            <p>
              They use the same name, so they’ll be sent to Home Assistant too, and so will the ThinQ app while your
              phone is on this Wi-Fi. When you’re done here, you can limit the record to the washer and dryer if your
              DNS server has rules for single clients.
            </p>
          </More>
        </Help>
      </Screen>
    )

  return (
    <Screen
      title={again ? 'Change the DNS record' : 'Add the DNS record'}
      lead="LG’s machines look for a server called common.lgthinq.com. With one record in your DNS server, that name leads to your Home Assistant for every device in your network."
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
              ? `Your network uses the DNS server at ${dnsServers.map((s) => (s.kind === 'other' ? s.address : `${s.address}, which looks like ${NAMES[s.kind]}`)).join(', and another at ')}. Choose the one you manage. It can be on your router or on any system in your network.`
              : 'The setup couldn’t find your DNS server from here. It may be on your router or on another system in your network.'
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
        <Form
          onSubmit={(e) => {
            e.preventDefault()
            void add.start({ kind: system, url: address, user, password }).then((a) => a.ok && setAgain(false))
          }}
        >
          <Fields>
            <TextField
              label={`Address of ${NAMES[system]}`}
              hint={
                found?.url && url === null
                  ? 'Found on your network. Change it if you use a different one.'
                  : 'The address of the page where you manage it, such as http://192.168.1.2'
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
                  ? 'If you use two-factor sign-in, enter an app password. The setup signs in to Pi-hole with it and doesn’t save it.'
                  : 'The setup signs in to AdGuard Home with it and doesn’t save it.'
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Fields>
          <Actions>
            <Button kind="main" type="submit" busy={add.busy} disabled={add.blocked}>
              Add the record
            </Button>
          </Actions>
        </Form>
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
        <div>
          <More title="My machines use a different DNS server">
            <p>
              Enter its address. If the check fails, the setup asks that server as well and shows you which one is
              missing the record.
            </p>
            <TextField
              label="Address of that DNS server"
              code
              inputMode="decimal"
              value={server}
              onChange={(e) => setServer(e.target.value.trim())}
            />
          </More>
        </div>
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

      <Help>
        <More title="What this changes" open>
          <p>
            The record only affects common.lgthinq.com, which LG’s appliances and the ThinQ app use. If you want to go
            back to LG’s servers, delete it.
          </p>
        </More>
      </Help>
    </Screen>
  )
}
