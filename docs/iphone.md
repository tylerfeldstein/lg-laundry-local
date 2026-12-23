# The iPhone's Live Activity, and the "finished" notification

<img src="images/live-activity/washer-and-dryer-dark.png" width="390" alt="Two Live Activities: Washer done at 6:42 PM, rinsing, and Dryer done at 6:50 PM, drying">

While a machine runs, its card is on the Lock Screen and in the Dynamic Island, with:
- the time it will be done, corrected as the machine changes its mind;
- a dot for each stage: filled is done, ringed is now, empty is to come;
- a bar with the progress.

Each machine has its own card. When both run, the one that finishes first gets the Dynamic Island. Nothing goes to LG: the
cards are sent by Home Assistant, through the same push service as its notifications.

You need Home Assistant 2026.7 or later, and the Home Assistant app on iOS 17.2 or later.

## Turn it on

In [the setup](install.md), the last step asks whether you want it, and plays a made-up cycle on the phone you choose. Open the Home
Assistant app once on each iPhone first, so that it tells Home Assistant that it can show the cards.

By hand:

1. In `configuration.yaml`, add `live_activity:` under `lg_laundry:`, level with `appliances:`

   ```yaml
   lg_laundry:
     appliances:
       - id: 01234567-89ab-cdef-0123-456789abcdef
         name: Washer
         type: washer
     live_activity:
       open: /lovelace/laundry   # optional: the page a tap opens
   ```

2. Restart Home Assistant.
3. Open the Home Assistant app once on each iPhone, so that it tells Home Assistant that it can show the cards.
4. Try it without doing laundry: Settings > Developer tools > Actions, choose **LG Laundry (local): Preview the Live
   Activity**, choose your phone, and press **Perform action**. It plays a whole cycle in under two minutes. The first time,
   iOS or the app asks whether to allow Live Activities.

Every iPhone signed in to the app gets the cards. To turn them off on one: Settings > Apps > Home Assistant > Live Activities
on that phone.

## What it does, and when

| When | On the phone |
|---|---|
| A cycle starts | The card appears. iOS announces a new card once; that can't be turned off |
| The next stage, a pause, every 5% or when the finish moves by 3 minutes | The card changes, silently |
| The load is done | The card turns green, and goes after a quarter of an hour |
| The cycle is cancelled | The card goes |
| You swipe the card away | It stays away until the next cycle |
| Home Assistant restarts | The card goes on where it was |

| | Dark | Light |
|---|---|---|
| Rinsing | <img src="images/live-activity/washer-rinsing-dark.png" width="300" alt="Washer done at 6:42 PM, Rinse is the current stage"> | <img src="images/live-activity/washer-rinsing-light.png" width="300" alt="The same in light"> |
| Paused | <img src="images/live-activity/washer-paused-dark.png" width="300" alt="Washer, Paused"> | <img src="images/live-activity/washer-paused-light.png" width="300" alt="The same in light"> |
| Done | <img src="images/live-activity/washer-done-dark.png" width="300" alt="Washer done, 6:42 PM, all stages filled, in green"> | <img src="images/live-activity/washer-done-light.png" width="300" alt="The same in light"> |
| Drying | <img src="images/live-activity/dryer-drying-dark.png" width="300" alt="Dryer done at 7:35 PM, Dry is the current stage"> | <img src="images/live-activity/dryer-drying-light.png" width="300" alt="The same in light"> |

The time is in 12 or 24 hours, by the country in Home Assistant's settings (Settings > System > General).

## The "finished" notification

The card doesn't sound when a load is done. For that, copy the automation
[examples/home-assistant/laundry-finished.yaml](../examples/home-assistant/laundry-finished.yaml) into `automations.yaml`. It
sends one notification with a picture of the machine to every phone with the app, Android too. In it, change:
- `image:` to your Home Assistant's **external** address. The phone fetches the picture itself, so an address that only works
  at home isn't enough. iOS doesn't take SVG here.
- `url:` to the page of your laundry.

## If it doesn't work

| What you see | Try |
|---|---|
| No card, or the preview says that the device can't show it | Open the Home Assistant app once on the phone. Check that Live Activities are on under Settings > Apps > Home Assistant |
| The card appears but doesn't change; the preview says that the phone hasn't reported the card | The phone must reach Home Assistant from where it is. Away from home that takes an external address in the app |
| Nothing after many tries in a row | iOS allows only so many new cards in a while, and says nothing. Wait an hour or two |
| A card stays as it was | The phone could not reach Home Assistant. Once it can, the card goes on, or goes away if the load is done. Opening the app helps |
| Changes come late | Silent changes are low priority: iOS may hold them back for a while to save power |
| The text is hidden until Face ID | Settings > Notifications > Show Previews: Always |
| `live_activity_off` in the log | A newer Home Assistant changed what this uses. Everything else works; please [open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues) |

## Coming from the automation of version 1.0

Remove the automation *Laundry Live Activity*: two would compete. Turn it on as above, and use the new automation. Then
delete the old entry under Settings > Devices & services > Entities, where it is left as unavailable.

## How it is made

Home Assistant's app draws the card and offers a title, a value, two lines of text and one bar, so the stages are text. The
app can also show a running countdown, but on the Lock Screen that takes the place of the text. That is why the card gives
the time of day, which stays right between two updates. The code is in `live_card.py` (what it shows) and
`live_activity.py` (sending it).
