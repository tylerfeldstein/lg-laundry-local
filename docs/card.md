# The laundry machine card

<img src="images/card.png" width="620" alt="The card for a washer that is washing and a dryer that is drying">

`custom:laundry-machine-card` draws the washer or dryer, animated to show what the machine is doing:
- The display shows the time left, and the door's ring fills with progress.
- The drum agitates, spins or tumbles, and water rises in the washer.
- The dryer glows warm while drying and cool while cooling, and steam rises on steam courses.
- The door opens on a door-open pause, and the ring turns red with the code on the display on an error.

Beside the drawing it shows:
- the status, course and settings;
- the time left and the finish time;
- a chip for each option that is on, and when detergent or softener has to be refilled.

Tapping the card opens the status entity.

### Install

Nothing to do: the integration loads the card in every dashboard. If it doesn't show up right after an update, reload the
page.

**If you installed the card by hand before version 1.2.0,** remove its dashboard resource
(`/local/laundry/laundry-machine-card.js`) and the folder `config/www/laundry/`, or browsers may keep using the old one.
Change `/local/laundry/` to `/lg_laundry/` in automations that show the drawings.

### Use

Edit a dashboard, add a card (the **+** in a section), open the tab **By card** and search for **Laundry machine**. Choose
washer or dryer. If the appliance has another name in `configuration.yaml`, enter the entity prefix: `my_washer` for `sensor.my_washer_status`.

In YAML:

```yaml
type: custom:laundry-machine-card
kind: washer          # washer or dryer: the drawing, and the default prefix and name
prefix: washer        # optional: the entity prefix (sensor.<prefix>_status); set it if you named the appliance differently
name: Washer          # optional
preview: washing      # optional, for trying it out: show this state whatever the machine reports
```

The card reads `lg_laundry`'s entities by prefix and leaves out the ones that don't exist.
[examples/home-assistant/dashboard.yaml](../examples/home-assistant/dashboard.yaml) is a Laundry Room view with both machines.

The iPhone's Live Activity and the "finished" notification have a page of their own: [iphone.md](iphone.md).
