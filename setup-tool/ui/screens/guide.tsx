// How it works and what to do, to read before, next to or after the setup. It has nothing that only works in the setup.
import { type ReactNode, useState } from 'react'
import cards from '../../../docs/images/card.png'
import phoneDark from '../../../docs/images/live-activity/washer-and-dryer-dark.png'
import phoneLight from '../../../docs/images/live-activity/washer-and-dryer-light.png'
import adguard from '../../../docs/images/servers/adguard-home.webp'
import pihole from '../../../docs/images/servers/pi-hole.webp'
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
    className="grid gap-6 border-t border-line py-10 first:border-0 first:pt-0 wide:py-12"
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
    about: 'In your router, or in a DNS server on any system in your network.',
    logos: ['adguard', 'pihole', 'unifi'],
  },
  {
    name: 'Ports 443 and 8886',
    about:
      'Free on the system that runs Home Assistant. If you have a reverse proxy, it can use 443, on that system or on another.',
    logos: ['nginx', 'caddy', 'traefik'],
  },
  {
    name: 'Wi-Fi with 2.4 GHz',
    about: 'Where the machine is, with a WPA2 password.',
    logos: ['wifi'],
  },
  {
    name: 'A laptop',
    about: 'The setup has to run close to the machine for a few minutes, on a computer with Wi-Fi.',
    logos: ['computer'],
  },
]

const WHAT: Record<Step, [you: string, setup: string]> = {
  home: [
    'Choose your Home Assistant and sign in as an administrator.',
    'Looks for it on your network and opens its login page.',
  ],
  integration: [
    'Choose how the LG Laundry integration gets into Home Assistant.',
    'Installs it, restarts Home Assistant and turns it on.',
  ],
  connection: [
    'Choose whether your machines connect to Home Assistant, a reverse proxy, or your own broker.',
    'Saves your choice and tests it by connecting the way a machine does. For a proxy or broker, it gives you the settings to paste.',
  ],
  dns: [
    'Choose what handles DNS in your network.',
    'Adds the record for you in AdGuard Home and Pi-hole. For other systems it shows you where to add it, and then checks it.',
  ],
  machines: [
    'Enter your Wi-Fi’s password, and hold the Wi-Fi button on the machine.',
    'Joins the machine’s own Wi-Fi, gives it yours, comes back and waits for it in Home Assistant.',
  ],
  finish: [
    'Choose whether you want a page with the machines, and cycles on the Lock Screen.',
    'Creates the page, and can play a sample cycle on your iOS device.',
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
        about="The machines connect straight to Home Assistant. This is the same for Home Assistant OS and for Docker with the host’s network."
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
        about="The app only accepts clients with a user name, and LG’s machines don’t send one. They use the MQTT server built into LG Laundry instead, and your other devices can keep using the app."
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
        about="The proxy uses the certificate that LG Laundry made, only for this one name. If the proxy runs on a different system from Home Assistant, MQTT gets a name and a DNS record of its own."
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
          <p>
            A machine may ask either of them, so add the record to both, or set up your router to hand out only one.
          </p>
        </More>
        <More title="You have other LG appliances">
          <p>
            They use the same name, so they’ll be sent to Home Assistant too, and so will the ThinQ app while your phone
            is on this Wi-Fi. AdGuard Home, Pi-hole and others can limit a record to single devices.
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
      <header className="-mx-4 -mt-6 mb-8 grid items-center gap-6 border-b border-line bg-surface px-4 py-6 sm:mx-0 sm:mt-0 sm:rounded-panel sm:border sm:px-6 wide:mb-12 wide:flex wide:gap-12 wide:p-12">
        <div className="grid flex-1 justify-items-start gap-4">
          <h1 tabIndex={-1} className="font-wide text-heading font-strong outline-none sm:text-display">
            Connect your LG washer and dryer to Home Assistant
          </h1>
          <p className="max-w-text text-ink-soft sm:text-lead">
            This guide explains what the setup changes in your network, what you need, and what to try when something
            doesn’t work. Read it first, or keep it open while you go.
          </p>
          {start}
        </div>
        <Pair className="h-32 w-auto sm:h-48 wide:h-60" />
      </header>
      <div className="grid gap-10 wide:flex wide:items-start wide:gap-12">
        <Contents parts={PARTS} />
        <article className="min-w-0 flex-1">
          <Part
            id="how"
            lead="LG’s machines look for a server called common.lgthinq.com. The setup makes that name lead to your Home Assistant, which then answers in LG’s place."
          >
            <h3 className="text-title font-strong">Before</h3>
            <Flow
              about="A new machine reports to LG’s servers over the internet, and Home Assistant gets whatever LG passes on."
              ways={[]}
              lg={{ words: 'Its status' }}
            />
            <h3 className="pt-2 text-title font-strong">After</h3>
            <Flow
              about="With the DNS record in place, the same name leads to Home Assistant. The LG Laundry integration answers there, and from then on the machine reports to it over your own network. It doesn’t need internet access any more."
              ways={[
                [['1. Where is common.lgthinq.com?', 'dns']],
                [['2. Where is my broker? Port 443', 'home']],
                [['3. Its status, on port 8886', 'home']],
              ]}
              lg={{ words: 'Nothing', cut: true }}
            />
            <h3 className="pt-2 text-title font-strong">What you get</h3>
            <Picture
              src={cards}
              alt="The cards of a washer that is washing and a dryer that is drying in Home Assistant"
            >
              Each machine gets a card in Home Assistant, along with entities for the settings on its panel.
            </Picture>
            <div className="wide:w-96">
              <Picture
                src={phoneLight}
                dark={phoneDark}
                alt="A washer and a dryer on a Lock Screen, each with the time that is left"
              >
                On an iOS device, you can follow a running cycle on the Lock Screen.
              </Picture>
            </div>
          </Part>

          <Part
            id="need"
            lead="Have these ready before you start. The setup tests what it can reach from this computer, and tells you when you need to check something yourself."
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

          <Part id="steps" lead="Plan about 15 minutes. You can return to a finished step at any time and change it.">
            <ol className="grid">
              {STEPS.map((step, i) => (
                <li key={step} className="flex gap-4">
                  <span aria-hidden className="grid grid-rows-steps justify-items-center">
                    <span className="grid size-8 place-items-center rounded-round bg-action font-strong text-on-action">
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
            lead="Where your machines connect depends on what else you run. Choose the home that’s most like yours to see a diagram of it."
          >
            <h3 className="text-title font-strong">When everything runs on its own system</h3>
            <Flow
              apart
              about="Your DNS server, reverse proxy, MQTT broker, and Home Assistant can each run on a different system, or share one. The setup asks for the address of each one you use. The addresses here are examples."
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
              label="Which one is most like yours?"
              value={kind}
              onPick={setKind}
              options={HOMES.map(({ key, name, logo }) => ({ key, name, logo: <Logo name={logo} /> }))}
            />
            {HOMES.find((h) => h.key === kind)?.show()}
          </Part>

          <Part
            id="dns"
            lead="You need one record that makes common.lgthinq.com lead to Home Assistant, or to your reverse proxy if you use one. Add it wherever your network’s DNS is handled."
          >
            <Record />
          </Part>

          <Part
            id="machine"
            lead="While it’s in setup mode, the machine has a Wi-Fi network of its own. The setup joins it to pass on the name and password of yours."
          >
            <div className="rounded-panel bg-frame p-4 ring-1 ring-line sm:p-6">
              <Panel />
            </div>
            <Steps>
              <li>Turn the machine on, without starting a cycle.</li>
              <li>
                Hold the button with the Wi-Fi symbol for about 3 seconds, until the symbol on the display blinks. The
                machine now has a Wi-Fi of its own, with a name that starts with LG.
              </li>
              <li>
                The setup joins it, and gives the machine your Wi-Fi. On a computer that can’t switch by itself, you
                join it. The page shows you its password.
              </li>
              <li>The symbol stops blinking and stays lit. A minute or two later the machine is in Home Assistant.</li>
            </Steps>
            <Flow
              about="Your computer talks directly to the machine for a few seconds, and then goes back to your Wi-Fi."
              from="computer"
              ways={[[['Your Wi-Fi’s name and password', 'machine']]]}
            />
          </Part>

          <Part
            id="wrong"
            lead="When a step fails, the setup shows the reason and what to try. The problems below are ones it can’t always see from this computer."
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
                  Check that the record is saved, and turn off a VPN, iCloud Private Relay, and private or secure DNS on
                  this computer. An old answer can stay for up to five minutes.
                </p>
              </More>
              <More title="Port 443 doesn’t answer">
                <p>
                  Something else has it, a firewall closes it, or the container doesn’t publish it. Look above for a
                  home like yours, and choose the same in the third step.
                </p>
              </More>
              <More title="A value is wrong, or a course has no name">
                <p>
                  LG Laundry may not know all codes of your model. Open the Machines step, and select Check its codes
                  next to the machine. You can name the codes there, and save a file to share them on GitHub.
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
                  Open Options at the top, choose Copy the log, and put it in an issue on GitHub. Passwords, addresses
                  of your machines and their ids are left out.
                </p>
              </More>
            </div>
          </Part>

          <Part id="back" lead="You can go back to the LG ThinQ app at any time.">
            <Steps>
              <li>Delete the DNS record.</li>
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
          Product names and logos belong to their owners. This project isn’t affiliated with any of them.
        </p>
      </footer>
    </>
  )
}
