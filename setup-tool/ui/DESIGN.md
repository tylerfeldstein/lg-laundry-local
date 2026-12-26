# The design

**Who and where.** Someone who runs Home Assistant, standing in the laundry room with a laptop on the machine. One hand may
be holding a button. They look away often, and have to see in a second where they are and what to do now.

**The name: Laundry Setup.** LG's name is not ours to use as a brand. The app is never called _LG_ anything: not in the bar,
the tab or a step. _LG Laundry_ is only said where it is the integration of that name in Home Assistant.

**The idea: one washer in a quiet room.** Cool greys, dark text, and one blue, for what can be done now. The washer has the
detail, so everything else stays plain: ordinary buttons, fields and lists. The only other colours are the logos of the
products people know, so that they find theirs at a glance.

**One thing to remember: the washer.** It is the one from the dashboard card, live. Its drum fills with water as the setup
gets on, it washes while something is being done, and its cycle ends when everything is. The display has the step. It always
shows something true, and nothing else on the page is decoration.

## Colour

| Token                                    | For                                                              |
| ---------------------------------------- | ---------------------------------------------------------------- |
| `ground`, `surface`                      | The page, and what is on it: the bar at the top, the task, tiles |
| `line`, `edge`                           | Between things; around fields and other things to use            |
| `frame`                                  | "In your home" in the diagrams, help, and what the pointer is on |
| `ink`, `ink-soft`                        | Text; `ink-soft` for what is second in rank                      |
| `picked`                                 | The chosen one of several                                        |
| `action`, `action-deep`                  | The main button, buttons of words, what is chosen, and the step  |
| `on-action`                              | Text on `action`                                                 |
| `water`                                  | The water of the washer, and the display of the panel            |
| `done`                                   | A step that is done                                              |
| `dark`                                   | Text and marks on `water` and `done`, the same in light and dark |
| `panel`, `metal`, `knob`                 | Only in the picture of a machine's panel                         |
| `good`, `bad`, `note`, each with `-tint` | Checked, failed, worth knowing. Always with an icon and words    |

Flat means flat: no shadows, no gradients, nothing see-through.

Light and dark follow the system until someone chooses in _Options_ (`appearance.ts`). Each token has both values, in `theme.css`. `tests/design.test.ts` measures them for WCAG
2.2 AA: 4.5:1 for text, 3:1 for the edges of fields, marks and the focus ring. A new pair of colours goes into that test.
Colour never says anything alone: a state has an icon of its own shape, and words.

## Type

Archivo, one family. Titles are set a little wide (`font-wide`), as names on appliances are. Sizes: `small`, `body`, `lead`,
`title`, `heading` (the parts of the guide, and titles on a phone), `display` (the title of a page). Three weights: `strong` for
titles, questions and labels, `medium` for the names of choices and for navigation, `normal` for the rest. So a question is
always larger and heavier than its answers. Text is at most 65 characters wide. Values that get typed or copied somewhere else
are in `font-code`.

## Layout

**One grid.** The bar, Setup and Guide share it: the side (`side`, 16rem), 3rem, and the content, in a page of at most `page`.
The name of the app is above the side, _Setup_ and _Guide_ start where the content starts, and _Options_ ends where it ends.
Below 60rem (`wide`) there is one column. On a phone the task goes from edge to edge.

**The bar at the top** has where you are and what it is about: the name, Setup and Guide, and the Home Assistant that is signed
in. What is needed now and then is behind _Options_, each with its name in words: light or dark, and the log. No icon stands
without a word. On a phone the Home Assistant is in there too.

**The side** has the washer and the steps, numbered because they are a sequence, each done one with its result. One thing marks
where you are: the tinted row. The mark in front says how far the step is: a tick, a filled number, a ring on the one that is
next. On a narrow screen there is the washer, the step with its name, and _All steps_, which opens the list. The side stays in
place only where all of it fits (`tall`).

**The task** is on the one panel of the page, one on a screen, in this order:

1. The way back, the title, and what it is for in a sentence or two.
2. The task. Everything that has an edge (lists, notices, code, lines) is as wide as the panel; fields are as wide as what goes
   into them (`field`), and only a path is `long`.
3. A line, what to know before going on (`note`), and the buttons, aligned left: one main one, then the others.
4. `Help`, on the foot of the panel: what may help but isn't needed. A field that a button uses is never below that button.

Space comes in steps of 4 px. 8 and 12 are inside of a thing, 20 between fields, 24 on a phone and 32 on a wide screen between
the parts of a task (`Form` and `Screen` do that), 48 around the panel's content. More room above a heading than below it.

- Choices are one list with a line between them, and a sentence each. Products are tiles with their logo.
- Lists are rows with a line between them, not cards. Nothing sits in a box in a box.
- Guide is one long page with its contents at the side, which show where you are.

## Things to use

- `main` is filled, one on a screen. `plain` has an edge, `quiet` is only words in `action`. Each has its own look under the
  pointer, pressed, with the focus and turned off.
- Going to another page is a link (`PageLink`), so it can be opened in a tab of its own. Doing something is a button.
- At least 44 px high for buttons, fields, steps and choices. The way back has 32 px, and links in a line of text have none of it.
- What opens says so (`aria-expanded`), and Escape closes _Options_ and gives the focus back.
- A button that goes away when it is pressed gives the focus to what took its place, or to the heading above it
  (`screens/codes/focus.ts`). A page that opens or closes gives it to the title.
- What someone typed is never lost: it is there again after the page is loaded anew, and if it can't be saved.

The rules behind this: [wizards](https://www.nngroup.com/articles/wizards/), [utility
navigation](https://www.nngroup.com/articles/utility-navigation/), [icons](https://www.nngroup.com/articles/icon-usability/) and
[forms](https://www.nngroup.com/articles/web-form-design/) by Nielsen Norman Group, [question
pages](https://design-system.service.gov.uk/patterns/question-pages/) and
[buttons](https://design-system.service.gov.uk/components/button/) by GOV.UK, [disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/)
by WAI-ARIA, and [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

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
