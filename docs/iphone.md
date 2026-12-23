# Lock Screen and notifications

While a machine runs, your iOS devices can show it on the Lock Screen, and iPhones that have one also in the Dynamic Island. You see
when it will be done, which stage it's in, and how far along it is:

<img src="images/live-activity/washer-and-dryer.png" width="390" alt="Two Live Activities. The washer is rinsing and done at 6:42 PM, and the dryer is drying and done at 6:50 PM.">

The stages are checkpoints on a track. It's solid up to where the machine is, and dashed from there on. The ring is the current
stage. The bar below shows how much of the time has passed. The washer's card is blue and the dryer's is amber, and both turn green
when the load is done. If both machines run, the one that finishes first gets the Dynamic Island.

Home Assistant sends the cards through the same service as its notifications. LG isn't involved.

You need Home Assistant 2026.7 or later, and the Home Assistant app on iOS 17.2 or later. Android phones can't show the cards, but
they do get the [notification](#get-a-notification-when-its-done).

## Turn it on

1. Open the Home Assistant app once on each device, so that Home Assistant knows it can show the cards.
2. In the last step of the [setup app](install.md#step-6-choose-where-to-see-it), select **Show running cycles**, and then **Finish**.
3. Choose your device under **Try it on an iOS device**, select **Play a sample cycle**, and lock it. The first time, iOS or the
   app asks whether to allow Live Activities.
4. Select **Go to the next stage** to watch the card change, and **Finish the cycle** at the end.

Every iOS device that's signed in to the app gets the cards. To turn them off on one of them, go to **Settings** > **Apps** > **Home
Assistant** > **Live Activities** on that device.

<details>
<summary>Turn it on in <code>configuration.yaml</code></summary>

Add `live_activity:` under `lg_laundry:`, and restart Home Assistant:

```yaml
lg_laundry:
  live_activity:
    open: /lovelace/laundry   # optional: the page that opens when you tap the card
```

To try it, go to **Settings** > **Developer tools** > **Actions**, and run **LG Laundry (local): Preview the Live Activity** for your
phone. It plays a whole cycle by itself in under two minutes.

</details>

## What to expect

| When | On the phone |
|---|---|
| A cycle starts | The card appears. iOS announces a new card once, and that can't be turned off. |
| The next stage starts, the machine is paused, or the finish time changes | The card changes without a sound. It also moves on with every 5% of the cycle. |
| The load is done | The card turns green, and disappears after 15 minutes. |
| The cycle is canceled | The card disappears. |
| You swipe the card away | It stays away until the next cycle. |
| Home Assistant restarts | The card continues where it was. |

| | |
|---|---|
| Rinsing | <img src="images/live-activity/washer-rinsing.png" width="360" alt="A blue card: Washer done at 6:42 PM. The track is solid from Wash to Rinse, and dashed from there to Spin."> |
| Paused | <img src="images/live-activity/washer-paused.png" width="360" alt="The same card with Paused instead of the time"> |
| Done | <img src="images/live-activity/washer-done.png" width="360" alt="A green card: Washer done, 6:42 PM. All checkpoints are filled."> |
| Drying | <img src="images/live-activity/dryer-drying.png" width="360" alt="An amber card: Dryer done at 7:35 PM. The track is dashed from Dry to Cool."> |

The time uses 12 or 24 hours, depending on the country in **Settings** > **System** > **General** in Home Assistant.

## Get a notification when it's done

The card is silent, also when a load is done. If you want a notification, copy the automation
[laundry-finished.yaml](../examples/home-assistant/laundry-finished.yaml) into `automations.yaml`. It sends one notification, with a
picture of the machine, to every phone that has the app. This works on Android too.

Change two addresses in it:

- `image:` needs the external address of your Home Assistant. The phone downloads the picture itself, so an address that only works
  at home isn't enough. iOS doesn't show SVG pictures here.
- `url:` is the page that opens when you tap the notification.

## If it doesn't work

| What you see | Try this |
|---|---|
| There's no card, or the sample says that the device can't show it | Open the Home Assistant app once on the phone. Check that Live Activities are on in **Settings** > **Apps** > **Home Assistant**. |
| The card appears but doesn't change | The phone has to be able to reach Home Assistant from where it is. If you aren't at home, the app needs an external address. |
| Nothing appears after you tried it many times | iOS limits how many new cards an app may show in a while, and doesn't tell you. Wait an hour or two. |
| A card is stuck | The phone couldn't reach Home Assistant. The card continues once it can, or disappears if the load is done. Opening the app helps. |
| Updates arrive late | They're sent without a sound, and iOS may hold those back for a while to save power. |
| The text is hidden until you unlock the phone | Set **Settings** > **Notifications** > **Show Previews** to **Always**. |
| The log has `live_activity_off` | A newer version of Home Assistant changed something this depends on. Everything else still works. [Please open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues). |

## Coming from the automation of version 1.0

Remove the automation *Laundry Live Activity*, because the two would get in each other's way.
Turn the cards on as shown above, and copy the new automation if you want the notification. Then delete the old entry in
**Settings** > **Devices & services** > **Entities**, where it's shown as unavailable.

## Why it looks the way it does

The Home Assistant app draws the card. It has room for a title, a value, two lines of text in one color, and one bar, so the track
with its checkpoints is made of text. The app also takes a color for the card. The track is as long as a small iPhone allows. With a
very large text size, the end of it can be cut off.

The app could also show a countdown, but on the Lock Screen that would replace the text. The card shows the time of day instead,
which stays right between two updates. If you want to change it, `live_card.py` decides what the card shows and `live_activity.py`
sends it.
