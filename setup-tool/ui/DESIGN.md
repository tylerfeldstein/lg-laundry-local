# The design

**Who and where.** Someone who runs Home Assistant, standing in the laundry room with a laptop on the machine. One hand may
be holding a button. They look away often, and have to see in a second where they are and what to do now.

**The idea: one washer in a quiet room.** Cool greys, dark text, and one flat pale blue, the water's. The washer has the
detail, so everything else stays plain: ordinary buttons, fields and lists. The only other colours are the logos of the
products people know, so that they find theirs at a glance.

**One thing to remember: the washer.** It is the one from the dashboard card, live. Its drum fills with water as the setup
gets on, it washes while something is being done, and its cycle ends when everything is. The display has the step. It always
shows something true, and nothing else on the page is decoration.

## Colour

| Token                                    | For                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------- |
| `ground`, `surface`                      | The page, and what is on it: the bar at the top, the task, tiles      |
| `line`, `edge`                           | Between things; around fields and other things to use                 |
| `frame`                                  | "In your home" in the diagrams                                        |
| `ink`, `ink-soft`                        | Text; `ink-soft` for what is second in rank                           |
| `picked`                                 | The chosen one of several                                             |
| `action`, `action-deep`                  | Pale blue: the one main action on a screen, and the step that is next |
| `done`                                   | A step that is done                                                   |
| `dark`                                   | Text and marks on these, the same in light and dark                   |
| `panel`, `metal`, `knob`                 | Only in the picture of a machine's panel                              |
| `good`, `bad`, `note`, each with `-tint` | Checked, failed, worth knowing. Always with an icon and words         |

Flat means flat: no shadows, no gradients, nothing see-through.

Light and dark follow the system until someone chooses at the top right (`appearance.ts`). Each token has both values, in `theme.css`. `tests/design.test.ts` measures them for WCAG
2.2 AA: 4.5:1 for text, 3:1 for the edges of fields, marks and the focus ring. A new pair of colours goes into that test.
Colour never says anything alone: a state has an icon of its own shape, and words.

## Type

Archivo, one family. Titles are set a little wide (`font-wide`), as names on appliances are. Sizes: `small`, `body`, `lead`,
`title`, `heading` (the parts of the guide), `display` (the title of a page). Text is at most 65 characters wide. Values that get typed or copied somewhere else are in `font-code`.

## Layout

- The bar at the top is the same everywhere: the name, Setup and Guide, the Home Assistant that is signed in, the log, and
  light or dark. It stays when the page scrolls.
- Setup has two columns. Left are the washer and the steps, numbered because they are a sequence, each done one with its
  result. Right is the task, on the one panel of the page. On a narrow screen they are below each other.
- One task on a screen, aligned left: title, what it is for in a sentence, the task, then its buttons right below it.
- Products to choose from are tiles with their logo. Other choices are rows, with a sentence each.
- Guide is one long page with its contents at the side, which show where you are.
- Lists are rows with a line between them, not cards. Nothing sits in a box in a box.
- More room above a heading than below it.

## Pictures

- The washer and dryer are renders of the dashboard card's models (`pictures/`, `components/machine.tsx`).
- Logos are in `logos/`, with where they are from. They are never recoloured beyond their maker's own colours, and always
  have the name beside them. LG's logo isn't used: `pictures/maker-cloud.svg` is a mark of our own for LG's cloud.
- Diagrams are `components/flow.tsx`, HTML and not images, so they can be read aloud, scale, and work in the dark. Who asks is
  on the left and who answers on the right, with the port on the way. Don't draw everything on one system: most homes
  have the DNS server, and often more, on another.
- No example is shown as if it were the user's: an address that isn't theirs is said to be an example.

## Motion

Only to show that something happens or has changed, 150 to 250 ms. The washer is the only thing that moves by itself.
With _reduce motion_ on, it is still and only its level changes.

## Words

- Nothing is chosen for the user. What was found is said where it is ("Found at 192.168.1.2"), and they choose.
- Buttons say what happens: _Add the record_, not _Next_. The name stays the same through the whole step.
- Write the way you'd explain it to a friend who is standing next to you: full sentences that say why, not a row of short
  verdicts. No slogans (_Send the machines home_), no praise for the setup, no "simply" or "just".
- A title says what this step is about: _Add the DNS record_, _Setup is complete_.
- _System_ is what Home Assistant, a DNS server, a proxy or a broker runs on. _This computer_ is only the one the setup runs on.
- _Washer_, _dryer_ or _machine_; not _appliance_, _device_ or _client_. _Home Assistant_, never _HA_.
- Say what is wrong and what to do. No apologies, no exclamation marks, no emoji.
- No label above a title, no words in capitals, no arrows in buttons.

## Rules for the code

- Every value comes from `theme.css`: no hex colours, no `[13px]`, no `style`. Tailwind's own colours, text sizes, radii and
  shadows are turned off, so a class that isn't in the theme does nothing. `tests/design.test.ts` looks for the rest. If a
  value is missing, add a token there and here.
- Screens are made of the parts in `components/`. If one can't do what you need, give it a variant instead of making a second.
- The page has no logic about the setup. It shows `State` (`src/web/state.ts`) and starts jobs. Whether something worked is
  decided in `src/web/engine.ts`, where it is tested.
- A tick means that it was checked. What can't be checked from this computer is said so.
- Every failure has a way on: what is wrong, what to do in that system, and a button that checks again (`help.tsx`).
