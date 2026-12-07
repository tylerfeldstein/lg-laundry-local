# The laundry machine card and notifications

## The card

`custom:laundry-machine-card` draws the washer or dryer, animated to show what the machine is doing:
- The display shows the time left, and the door's ring fills with progress.
- The drum agitates, spins or tumbles, and water rises in the washer.
- The dryer glows warm while drying and cool while cooling, and steam rises on steam courses.
- The door opens on a door-open pause, and the ring turns red with the code on the display on an error.

Beside the drawing it shows:
- the status, course and settings;
- the time left and the finish time;
- a chip for each option that is on.

Tapping the card opens the status entity.

### Install

1. Copy [`www/laundry/`](../www/laundry/) to your Home Assistant `config/www/laundry/`.
2. Add the card as a dashboard resource: Settings → Dashboards → ⋮ → Resources → Add resource, URL
   `/local/laundry/laundry-machine-card.js`, type *JavaScript module*. In a YAML dashboard, add it under
   `lovelace: resources:` instead.
3. After updating the file, add or change `?v=<anything>` at the end of the URL so browsers load the new one.

### Use

```yaml
type: custom:laundry-machine-card
kind: washer          # washer or dryer: the drawing, and the default prefix and name
prefix: washer        # optional: the entity prefix (sensor.<prefix>_status); set it if you named the appliance differently
name: Washer          # optional
preview: washing      # optional, for trying it out: show this state whatever the machine reports
```

The card reads `lg_laundry`'s entities by prefix and leaves out the ones that don't exist.
[examples/dashboard.yaml](../examples/dashboard.yaml) is a Laundry Room view with both machines.

## The "finished" notification and iPhone Live Activity

[examples/laundry-live-activity.yaml](../examples/laundry-live-activity.yaml) is an automation for the Home Assistant
iOS app (Home Assistant 2026.7+, iOS 17.2+). While a machine runs, every phone and iPad signed in to the app shows a
Live Activity with the cycle's steps as a tracker (`● Wash  ›  ◉ Rinse  ›  ○ Spin`, or `◉ Dry  ›  ○ Cool`), a progress
bar and a countdown that the phone runs itself.

It is pushed only at a checkpoint: a new step, a pause or a resume. The push that starts it is passive, and updates are
silent. A status change to or from `unavailable` (Home Assistant restarting) pushes nothing. When the cycle ends, the
Live Activity is cleared and each device gets one time-sensitive "finished" alert, which sounds and shows the
machine's drawing.

The Live Activity draws only one plain bar, so the checkpoints are text. Home Assistant keeps each activity's update
token in memory only: after a restart mid-cycle, the next checkpoint starts the activity again, and that start can
sound.

Before you use it:

- Set `image:` to your Home Assistant's **external** URL (`https://<your Home Assistant>/local/laundry/washer.png`).
  The phone fetches the picture itself, and a relative path fails away from home. `washer.png` and `dryer.png` are in
  `www/laundry/`. iOS notifications don't take SVG.
- Set `url:` to your laundry view's path.
- It sends to every device of the `mobile_app` integration. To limit that, replace `targets` with a list of your
  `notify.mobile_app_…` actions.
- To turn the Live Activity off on one device: iOS Settings → Home Assistant → Live Activities.

If your phone hides the Live Activity's text on the lock screen until Face ID unlocks it, that is iOS's
Settings → Notifications → Show Previews (or the same setting per app). Set it to Always.
