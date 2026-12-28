# The laundry machine card

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="images/card.png">
  <source media="(prefers-color-scheme: dark)" srcset="images/cards-moving-dark.webp">
  <img src="images/cards-moving.webp" width="820" alt="The cards of a washer and a dryer, going through a cycle. The washer washes, rinses, and spins, the dryer dries and cools, and then both are done.">
</picture>

The card shows your washer or dryer in 3D, and it moves the way the machine does:

- The display shows the time left, and the light around the window fills with progress.
- The drum tumbles, rocks to and fro, or carries the load to the top and drops it, as fits the course. Before a spin, it spreads
  the load along its wall. The faster the spin setting, the faster it turns.
- The clothes crumple, fall over each other, and cast shadows. Wet ones are heavy, cling together, drip, and splash. In the dryer,
  they get lighter and looser as they dry.
- Water runs in, rises, and is let out. Its color follows the temperature, and more soil means murkier water.
- The dryer glows warm while drying and cool while cooling. A steam course fills the drum with steam.
- The load follows the course: towels, jeans, bedding, or an empty drum for Tub Clean.
- While the machine is paused, the drum is dark, and the light around the window breaks into short dashes. The bar turns gray.
- The door opens on a door-open pause, and the light turns red with the code on the display on an error.

To save power, the card only draws while you can see it and something moves. It also stops while a dialog is open over it. If you
turned on reduced motion on your device, the picture stays still. A browser without WebGL 2 shows a simpler drawing.

<img src="images/card-door.png" width="620" alt="A washer and a dryer that are paused with their doors open. You see the hinges, the latches, the seals and the laundry in the drums.">

Next to the picture, you see the status, the course and its settings, and the time that's left. Below the progress bar, there's
room for the options that are on, and for a reminder when detergent or softener has to be refilled. If they don't all fit, you'll
see one and a number such as **+3**.

While a machine is off, its card shows when the last load ended and how long it took. The cards keep the same height whatever the
machines are doing, so nothing on your dashboard moves when a cycle starts:

<img src="images/card-off.png" width="620" alt="A washer that is washing, with 38 minutes left, next to a dryer that is off. Its last load ended yesterday at 6:42 PM and took 41 minutes. Both cards have the same height.">

On an error, the card says in words what is wrong and what you can do first, next to the code from the display. The words come from
LG's own manuals and support pages. Not every code is explained there. For the others, the card shows only the code.

<img src="images/card-error.png" width="620" alt="A washer that can't drain. Its card says what to check, and shows the code OE. Next to it is a dryer that is paused, with a dark drum, a dashed light and a gray bar.">

Select the card to open the status entity.

## Install

The card comes with the integration, so you don't have to install it. If it doesn't show up right after an update, reload the
page.

If you copied the card into Home Assistant yourself before version 1.1.0, remove its dashboard resource
(`/local/laundry/laundry-machine-card.js`) and the folder `config/www/laundry/`, or browsers may keep using the old one.
Change `/local/laundry/` to `/lg_laundry/` in automations that show the drawings.

## Add it to a dashboard

The last step of the [setup app](install.md#step-6-choose-where-to-see-it) can make a page with a card for each machine. To add one to
a dashboard you already have:

1. Edit the dashboard, and select the **+** in a section.
2. Open the **By card** tab, and search for **Laundry machine**.

   <img src="images/servers/add-card.webp" width="620" alt="The dialog for a new card in Home Assistant, with the By card tab open and a search for laundry.">

3. Choose **Washer** or **Dryer**.
4. If you gave the machine a different name, enter the prefix of its entities. For `sensor.my_washer_status`, that's `my_washer`.

You can also write it in YAML:

```yaml
type: custom:laundry-machine-card
kind: washer          # washer or dryer: the drawing, and the default prefix and name
prefix: washer        # optional: the entity prefix (sensor.<prefix>_status); set it if you named the appliance differently
name: Washer          # optional
finish: black         # optional: black (black steel, the default) or white
picture_only: true    # optional: only the machine, without the words and without a card around it
preview: washing      # optional, for trying it out: show this state whatever the machine reports
```

With `picture_only`, or **Picture only** in the card's settings, you can put the machine on a page of your own, for example in a
picture of your laundry room. It has no background and is as wide as the place it gets. A screen reader reads what the machine is
doing.

<img src="images/card-picture-only.png" width="380" alt="A washer and a dryer side by side, only the machines, without words and without cards.">

The card leaves out what your machine doesn't report. For a page with both machines, you can copy
[dashboard.yaml](../examples/home-assistant/dashboard.yaml).

To see a cycle on your phone, or get a notification when it's done, see [Your laundry on your phone](phones.md).
