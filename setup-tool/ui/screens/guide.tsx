// How it works and what to do, to read before, next to or after the setup. It has nothing that only works in the setup.
import { type ReactNode, useState } from 'react'
import adguard from '../../../docs/images/adguard-home.png'
import cards from '../../../docs/images/card.png'
import phoneDark from '../../../docs/images/live-activity/washer-and-dryer-dark.png'
import phoneLight from '../../../docs/images/live-activity/washer-and-dryer-light.png'
import pihole from '../../../docs/images/pi-hole.png'
import type { Go } from '../app.tsx'
import { Button, Choices, More, Picture, Snippet, Steps, Values } from '../components/basics.tsx'
import { Contents } from '../components/contents.tsx'
import { Flow } from '../components/flow.tsx'
import { Logo, type LogoName } from '../components/logo.tsx'
import { Pair } from '../components/machine.tsx'
import { Panel } from '../components/panel.tsx'
import { NAMES as SYSTEM_NAMES, systemTiles, whereToAdd } from '../dns-guides.tsx'
import { type System, settings } from '../dns-settings.ts'
import { PORTS } from '../help.tsx'
import { useSetup } from '../setup.ts'
import { current, NAMES, STEPS, type Step } from '../steps.ts'

const PARTS = [
  ['how', 'How it works'],
  ['need', 'What you need'],
  ['steps', 'The six steps'],
  ['homes', 'Your kind of home'],
  ['dns', 'The DNS record'],
  ['machine', 'At the machine'],
  ['wrong', 'Troubleshooting'],
  ['back', 'Going back to LG'],
] as const
type PartId = (typeof PARTS)[number][0]
const TITLES = Object.fromEntries(PARTS) as Record<PartId, string>

const Part = ({ id, lead, children }: { id: PartId; lead: string; children: ReactNode }) => (
  <section
    id={id}
    aria-labelledby={`${id}-title`}
    className="grid scroll-mt-4 gap-6 border-t border-line pt-10 pb-14 first:border-0 first:pt-0"
  >
    <header className="grid gap-2">
      <h2 id={`${id}-title`} tabIndex={-1} className="font-wide text-heading font-strong outline-none">
        {TITLES[id]}
      </h2>
      <p className="max-w-text text-lead text-ink-soft">{lead}</p>
    </header>
    {children}
  </section>
)

const NEEDS: { name: string; about: string; logos: LogoName[] }[] = [
  {
    name: 'Home Assistant',
    about: 'With a user who is an administrator. Home Assistant OS and Docker both work.',
    logos: ['home', 'docker'],
  },
  {
    name: 'A way to add a DNS record',
    about: 'In your router, or in a DNS server on any computer in your network.',
    logos: ['adguard', 'pihole', 'unifi'],
  },
  {
    name: 'Ports 443 and 8886',
    about: 'Free on the computer that runs Home Assistant. A reverse proxy can take 443, there or on another computer.',
    logos: ['nginx', 'caddy', 'traefik'],
  },
  {
    name: 'Wi-Fi with 2.4 GHz',
    about: 'Where the machine is, with a WPA2 password.',
    logos: ['wifi'],
  },
  {
    name: 'This computer near the machine',
    about: 'For a few minutes, with Wi-Fi of its own.',
    logos: ['computer'],
  },
]

const WHAT: Record<Step, [you: string, setup: string]> = {
  home: [
    'Choose your Home Assistant and sign in as an administrator.',
    'Looks for it on your network. It never sees your password.',
  ],
  integration: [
    'Choose how LG Laundry gets into Home Assistant.',
    'Installs it, restarts Home Assistant and turns it on.',
  ],
  connection: [
    'Say whether your machines connect to Home Assistant, a reverse proxy or your own broker.',
    'Saves that, then connects like a machine does. For a proxy or a broker you get the settings to paste.',
  ],
  dns: [
    'Say what handles DNS in your network.',
    'Adds the record in AdGuard Home and Pi-hole. For others it shows where, and then checks it.',
  ],
  machines: [
    'Enter your Wi-Fi’s password, and hold the Wi-Fi button on the machine.',
    'Joins the machine’s own Wi-Fi, gives it yours, comes back and waits for it in Home Assistant.',
  ],
  finish: [
    'Choose whether you want a page with the machines, and cycles on the Lock Screen.',
    'Makes the page. You can play a made-up cycle on your iPhone.',
  ],
}

type HomeKind = 'free' | 'docker' | 'app' | 'proxy' | 'broker' | 'apart'
const HOMES: { key: HomeKind; name: string; logo: LogoName; show: () => ReactNode }[] = [
  {
    key: 'free',
    name: 'Port 443 is free',
    logo: 'home',
    show: () => (
      <Flow
        about="The simplest one. It is the same for Home Assistant OS and for Home Assistant in Docker with the host’s network."
        ways={[[['Ports 443 and 8886', 'home']]]}
      />
    ),
  },
  {
    key: 'docker',
    name: 'Docker, with a network of its own',
    logo: 'docker',
    show: () => (
      <>
        <Flow
          about="The container has to publish both ports. Change its compose file, and create the container again."
          ways={[[['Ports 443 and 8886, published', 'home']]]}
        />
        <Snippet about="compose.yaml" text={PORTS} />
      </>
    ),
  },
  {
    key: 'app',
    name: 'The Mosquitto app of Home Assistant',
    logo: 'mosquitto',
    show: () => (
      <Flow
        about="The app turns away everything that has no user name, and the machines have none. So they use the MQTT server that LG Laundry brings, and the app stays as it is for your other devices."
        ways={[[['Port 8886, without a user name', 'home']]]}
      />
    ),
  },
  {
    key: 'proxy',
    name: 'A reverse proxy has port 443',
    logo: 'server',
    show: () => (
      <Flow
        about="The proxy uses the certificate that LG Laundry made, only for this one name. If it is on another computer than Home Assistant, MQTT gets a name and a record of its own."
        ways={[
          [
            ['Port 443', 'proxy'],
            ['Port 8123', 'home'],
          ],
          [['Port 8886', 'home']],
        ]}
      />
    ),
  },
  {
    key: 'broker',
    name: 'My own MQTT broker',
    logo: 'mosquitto',
    show: () => (
      <Flow
        about="Your broker gets one more listener, with TLS and without a user name, and an ACL that lets each machine use only its own topics."
        ways={[
          [['Port 443', 'home']],
          [
            ['Port 8883, or yours', 'broker'],
            ['MQTT', 'home'],
          ],
        ]}
      />
    ),
  },
  {
    key: 'apart',
    name: 'Machines on a network of their own',
    logo: 'wifi',
    show: () => (
      <Flow
        about="On an IoT or guest network, the firewall has to let the machines reach three things. Everything else can stay closed, the internet too."
        ways={[
          [
            ['Port 53', 'firewall'],
            ['DNS', 'dns'],
          ],
          [
            ['Ports 443 and 8886', 'firewall'],
            ['Both', 'home'],
          ],
        ]}
      />
    ),
  },
]

const EXAMPLE = [{ name: 'common.lgthinq.com', address: '192.168.1.20' }]
const PICTURES: Partial<Record<System, [string, string]>> = {
  adguard: [adguard, 'DNS rewrites in AdGuard Home, with common.lgthinq.com leading to 192.168.1.20'],
  pihole: [pihole, 'Local DNS Records in Pi-hole, with common.lgthinq.com leading to 192.168.1.20'],
}

function Record() {
  const state = useSetup()
  const [system, setSystem] = useState<System | null>(null)
  const yours = state.records.length > 0 && state.records.every((r) => r.address)
  const records = yours ? state.records : EXAMPLE
  const paste = system && settings(system, records)
  const picture = system && PICTURES[system]
  return (
    <>
      <div className="grid gap-2">
        <Values
          rows={records.flatMap((r) => [
            { name: 'Name', value: r.name },
            { name: 'Address', value: r.address },
          ])}
        />
        {!yours && (
          <p className="text-small text-ink-soft">This address is an example. Yours is here after the third step.</p>
        )}
      </div>
      <Choices
        tiles
        label="Where is your DNS handled?"
        hint="Choose one to see where the record goes."
        value={system}
        onPick={setSystem}
        options={systemTiles()}
      />
      {system && (
        <div className="grid gap-4 rounded-panel bg-surface p-5 ring-1 ring-line">
          <h3 className="text-title font-strong">{SYSTEM_NAMES[system]}</h3>
          <Steps>
            {whereToAdd(system, records).map((step, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the steps of one system never change places
              <li key={i}>{step}</li>
            ))}
          </Steps>
          {paste && <Snippet {...paste} />}
          {picture && <Picture src={picture[0]} alt={picture[1]} />}
        </div>
      )}
      <div>
        <More title="Your router gives out two DNS servers">
          <p>A machine may ask either of them, so both need the record. Or let the router give out only one.</p>
        </More>
        <More title="You have other LG appliances">
          <p>
            The record sends them to Home Assistant too, and the ThinQ app while your phone is on this Wi-Fi. AdGuard
            Home, Pi-hole and others can limit a record to single devices.
          </p>
        </More>
      </div>
    </>
  )
}

export function Guide({ go }: { go: Go }) {
  const state = useSetup()
  const next = current(state)
  const [kind, setKind] = useState<HomeKind | null>(null)
  const start = (
    <Button kind="main" onClick={() => go(next)}>
      {next === 'home' ? 'Start the setup' : state.finished ? 'Open the setup' : `Go on with ${NAMES[next]}`}
    </Button>
  )
  return (
    <>
      <header className="mb-10 grid items-center gap-6 rounded-panel bg-surface p-6 ring-1 ring-line wide:mb-14 wide:flex wide:gap-12 wide:p-10">
        <div className="grid flex-1 justify-items-start gap-4">
          <h1 tabIndex={-1} className="font-wide text-display font-strong outline-none">
            Your washer and dryer, without LG’s cloud
          </h1>
          <p className="max-w-text text-lead text-ink-soft">
            What happens in your network, what you do for it, and where. The setup does most of it, and checks the rest.
          </p>
          {start}
        </div>
        <Pair className="h-48 w-auto wide:h-64" />
      </header>
      <div className="grid gap-10 wide:flex wide:items-start wide:gap-16">
        <Contents parts={PARTS} />
        <article className="min-w-0 max-w-article flex-1">
          <Part
            id="how"
            lead="A ThinQ machine finds LG by a name: common.lgthinq.com. That name is all that has to change."
          >
            <h3 className="text-title font-strong">Before</h3>
            <Flow
              about="The machine tells LG everything it does, over the internet. Home Assistant only gets what LG passes on."
              ways={[]}
              lg={{ words: 'All it does' }}
            />
            <h3 className="pt-2 text-title font-strong">After</h3>
            <Flow
              about="In your network, the name now leads to Home Assistant. LG Laundry answers there the way LG does. The machine doesn’t need the internet any more, and nothing leaves your home."
              ways={[
                [['1. Where is common.lgthinq.com?', 'dns']],
                [['2. How do I connect? Port 443', 'home']],
                [['3. All it does. Port 8886', 'home']],
              ]}
              lg={{ words: 'Nothing', cut: true }}
            />
            <h3 className="pt-2 text-title font-strong">What you get</h3>
            <Picture
              src={cards}
              alt="The cards of a washer that is washing and a dryer that is drying in Home Assistant"
            >
              A card for each machine in Home Assistant, and an entity for everything its panel shows.
            </Picture>
            <div className="wide:w-96">
              <Picture
                src={phoneLight}
                dark={phoneDark}
                alt="A washer and a dryer on an iPhone’s Lock Screen, each with the time that is left"
              >
                Running cycles on the Lock Screen of an iPhone, if you want.
              </Picture>
            </div>
          </Part>

          <Part
            id="need"
            lead="Five things. The setup checks what it can see from this computer, and tells you what it can’t."
          >
            <ul className="divide-y divide-line rounded-panel bg-surface px-5 ring-1 ring-line">
              {NEEDS.map(({ name, about, logos }) => (
                <li key={name} className="grid gap-3 py-4 wide:flex wide:items-center wide:gap-6">
                  <span className="flex gap-1.5 wide:w-32 wide:shrink-0">
                    {logos.map((logo) => (
                      <Logo key={logo} name={logo} />
                    ))}
                  </span>
                  <span>
                    <b className="block font-strong">{name}</b>
                    <span className="text-ink-soft">{about}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Part>

          <Part id="steps" lead="About 15 minutes. You can go back to any step later and change it.">
            <ol className="grid">
              {STEPS.map((step, i) => (
                <li key={step} className="flex gap-4">
                  <span aria-hidden className="grid grid-rows-steps justify-items-center">
                    <span className="grid size-8 place-items-center rounded-round bg-action font-strong text-dark">
                      {i + 1}
                    </span>
                    {i < STEPS.length - 1 && <span className="w-0.5 bg-line" />}
                  </span>
                  <div className="grid min-w-0 flex-1 gap-3 pt-0.5 pb-8">
                    <h3 className="text-title font-strong">{NAMES[step]}</h3>
                    <dl className="grid gap-3 wide:grid-cols-2 wide:gap-8">
                      {(['You', 'The setup'] as const).map((who, at) => (
                        <div key={who}>
                          <dt className="text-small font-strong text-ink-soft">{who}</dt>
                          <dd>{WHAT[step][at]}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </li>
              ))}
            </ol>
          </Part>

          <Part
            id="homes"
            lead="Where the machines connect depends on what else you run. Choose what is like yours to see the way they take."
          >
            <h3 className="text-title font-strong">Everything can be on a computer of its own</h3>
            <Flow
              apart
              about="DNS server, reverse proxy, MQTT broker and Home Assistant can each run on another computer, share one, or not be there at all. The setup asks for the address of each one that you use. These addresses are examples."
              ways={[
                [['DNS', 'dns']],
                [
                  ['Port 443', 'proxy'],
                  ['Port 8123', 'home'],
                ],
                [
                  ['Port 8883', 'broker'],
                  ['MQTT', 'home'],
                ],
              ]}
            />
            <Choices
              tiles
              label="What is it like at your place?"
              value={kind}
              onPick={setKind}
              options={HOMES.map(({ key, name, logo }) => ({ key, name, logo: <Logo name={logo} /> }))}
            />
            {HOMES.find((h) => h.key === kind)?.show()}
          </Part>

          <Part
            id="dns"
            lead="One record makes common.lgthinq.com lead to Home Assistant, or to your reverse proxy. Add it where your network’s DNS is handled."
          >
            <Record />
          </Part>

          <Part
            id="machine"
            lead="The machine has a Wi-Fi of its own while it is set up. Through it, it learns the name and password of yours."
          >
            <Panel />
            <Steps>
              <li>Turn the machine on, without starting a cycle.</li>
              <li>
                Hold the button with the Wi-Fi symbol for about 3 seconds, until the symbol on the display blinks. The
                machine now has a Wi-Fi of its own, named LGE_ and more.
              </li>
              <li>
                The setup joins it, and gives the machine your Wi-Fi. On a computer that can’t switch by itself, you
                join it. Its password is the last four characters of its name, twice.
              </li>
              <li>The symbol stops blinking and stays lit. A minute or two later the machine is in Home Assistant.</li>
            </Steps>
            <Flow
              about="For these few seconds this computer talks to the machine alone. Then it goes back to your Wi-Fi."
              from="computer"
              ways={[[['Your Wi-Fi’s name and password', 'machine']]]}
            />
          </Part>

          <Part
            id="wrong"
            lead="The setup says what is wrong at the step where it happens. These are the ones that you see at the machine or in your network."
          >
            <div>
              <More title="The Wi-Fi symbol keeps blinking, or goes off">
                <p>
                  The machine isn’t on your Wi-Fi. Check the password, and that the Wi-Fi has 2.4 GHz and WPA2. Then set
                  it up again.
                </p>
              </More>
              <More title="The symbol is lit, but the machine doesn’t appear">
                <p>
                  It is on your Wi-Fi but doesn’t find Home Assistant. Mostly it asks another DNS server than this
                  computer, or a firewall is in between. Check the DNS step, then turn the machine off and on.
                </p>
              </More>
              <More title="The check says that the name still leads to LG">
                <p>
                  Look whether the record is saved, and turn off a VPN, iCloud Private Relay, and private or secure DNS
                  on this computer. An old answer can stay for up to five minutes.
                </p>
              </More>
              <More title="Port 443 doesn’t answer">
                <p>
                  Something else has it, a firewall closes it, or the container doesn’t publish it. Look above for a
                  home like yours, and choose the same in the third step.
                </p>
              </More>
              <More title="You changed something and want to do a step again">
                <p>
                  Open Setup, and choose any step that is done. Each one has what you need to change it. What depends on
                  it is checked again.
                </p>
              </More>
              <More title="You need help">
                <p>
                  Choose Copy the log at the top, and put it in an issue on GitHub. Passwords, addresses of your
                  machines and their ids are left out.
                </p>
              </More>
            </div>
          </Part>

          <Part id="back" lead="Nothing in the machine changes for good.">
            <Steps>
              <li>Take the DNS record out.</li>
              <li>Set the machine up again with the LG ThinQ app.</li>
              <li>
                In Home Assistant, delete LG Laundry under Settings &gt; Devices &amp; services, if you don’t need its
                history.
              </li>
            </Steps>
          </Part>
        </article>
      </div>
      <footer className="border-t border-line pt-6 text-small text-ink-soft">
        <p className="max-w-text">
          Product names and logos belong to their owners. None of them has anything to do with this project.
        </p>
      </footer>
    </>
  )
}
