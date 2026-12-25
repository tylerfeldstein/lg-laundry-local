# Your laundry on your phone

While a machine runs, your phone can show how far it is and when it will be done.

On an iPhone or iPad it's a Live Activity on the Lock Screen, and iPhones that have a Dynamic Island show it there too. The countdown
runs by itself, the time at the right is when the load will be done, and the bar is the whole cycle:

<img src="images/live-activity/washer-and-dryer.png" width="390" alt="Two Live Activities. The washer has 41:59 left and is done at 6:42 PM, with a blue bar. The dryer has 49:59 left and is done at 6:50 PM, with an amber bar.">

On Android it's a Live Update, and its bar has the stages. Each has its own color, and the small washer or dryer on the bar shows where
the cycle is now:

<picture><source media="(prefers-color-scheme: dark)" srcset="images/live-update/washer-and-dryer.dark.webp"><img src="images/live-update/washer-and-dryer.webp" width="390" alt="Two notifications. The dryer is drying, in a long orange part with a short blue one after it. The washer is rinsing, in the second of three parts."></picture>

If both machines run, each has its own card. On an iPhone, the one that finishes first gets the Dynamic Island.

Home Assistant sends the cards through the same service as its notifications. LG isn't involved.

You need Home Assistant 2026.7 or later, and the Home Assistant app on your phone. iPhones and iPads need iOS 17.2 or later. The stages
in the bar need Android 16 or later, and an older version shows a notification with a plain bar.

## Turn it on

1. Open the Home Assistant app once on each phone, so that Home Assistant knows about it.
2. In the last step of the [setup app](install.md#step-6-choose-where-to-see-it), select **Show running cycles**, and then **Finish**.
3. Choose your phone under **Try it on your phone**, select **Play a sample cycle**, and lock it. The first time, the phone may ask
   whether to allow it.
4. Select **Go to the next stage** to watch the card change, and **Finish the cycle** at the end.

Every phone and tablet that's signed in to the app gets the cards. You can turn them off on one of them:

- On iOS, go to **Settings** > **Apps** > **Home Assistant** > **Live Activities**.
- On Android, go to **Settings** > **Apps** > **Home Assistant** > **Notifications**, and turn off **Laundry**. It's in the list after
  the first cycle.

<details>
<summary>Turn it on in <code>configuration.yaml</code></summary>

Add `live_activity:` under `lg_laundry:`, and restart Home Assistant:

```yaml
lg_laundry:
  live_activity:
    open: /lovelace/laundry   # optional: the page that opens when you tap the card
```

To try it, go to **Settings** > **Developer tools** > **Actions**, and run **LG Laundry (local): Preview a cycle on a phone**. It plays
a whole cycle by itself in under two minutes.

</details>

## What to expect

| When | On the phone |
|---|---|
| A cycle starts | The card appears. iOS announces a new card once, and that can't be turned off. Android stays silent. |
| The next stage starts, the machine is paused, or the finish time changes | The card changes without a sound. It also moves on with every 5% of the cycle. |
| The load is done | The bar is full, and the card disappears after 15 minutes. |
| The cycle is canceled | The card disappears. |
| You swipe the card away | It stays away until the next cycle. |
| Home Assistant restarts | The card continues where it was. |

| | iPhone | Android |
|---|---|---|
| Running | <img src="images/live-activity/washer-running.png" width="300" alt="Washer, 41:59 left, done at 6:42 PM, with a blue bar"> | <picture><source media="(prefers-color-scheme: dark)" srcset="images/live-update/washer-spinning.dark.webp"><img src="images/live-update/washer-spinning.webp" width="300" alt="Washer: spinning. The blue and teal parts are full, and the marker is at the start of the violet one."></picture> |
| Paused | <img src="images/live-activity/washer-paused.png" width="300" alt="Washer, paused, 42 min left, with a gray bar"> | <picture><source media="(prefers-color-scheme: dark)" srcset="images/live-update/washer-paused.dark.webp"><img src="images/live-update/washer-paused.webp" width="300" alt="Washer: paused, 30 min left. The bar stays where it was."></picture> |
| Done | <img src="images/live-activity/washer-done.png" width="300" alt="Washer, done, finished at 6:42 PM, with a full green bar"> | <picture><source media="(prefers-color-scheme: dark)" srcset="images/live-update/washer-done.dark.webp"><img src="images/live-update/washer-done.webp" width="300" alt="Washer: done. All three parts of the bar are full."></picture> |
| Dryer | <img src="images/live-activity/dryer-running.png" width="300" alt="Dryer, 1:34:59 left, done at 7:35 PM, with an amber bar"> | <picture><source media="(prefers-color-scheme: dark)" srcset="images/live-update/dryer-drying.dark.webp"><img src="images/live-update/dryer-drying.webp" width="300" alt="Dryer: drying. The orange part is a third full, and a short blue one for cooling is still to come."></picture> |

This is the open Dynamic Island:

<img src="images/live-activity/dynamic-island.png" width="390" alt="Washer, done at 6:42 PM, with 41:59 left and a blue bar">

The stages of a washer are washing, rinsing and spinning, and those of a dryer are drying and cooling. The machines don't say in advance
how long each stage takes. Until a stage starts, the bar on Android has it where it usually starts, and then corrects it.

The time uses 12 or 24 hours, depending on the country in **Settings** > **System** > **General** in Home Assistant.

## Get a notification when it's done

The card is silent, also when a load is done. If you want a notification, copy the automation
[laundry-finished.yaml](../examples/home-assistant/laundry-finished.yaml) into `automations.yaml`. It sends one notification, with a
picture of the machine, to every phone that has the app.

Change two addresses in it:

- `image:` needs the external address of your Home Assistant. The phone downloads the picture itself, so an address that only works
  at home isn't enough. iOS doesn't show SVG pictures here.
- `url:` is the page that opens when you tap the notification.

## If it doesn't work

| What you see | Try this |
|---|---|
| There's no card, or the sample says that the device can't show it | Open the Home Assistant app once on the phone. In the phone's settings for the app, check that Live Activities are on (iOS), or that notifications and **Laundry** are on (Android). |
| The card appears but doesn't change | The phone has to be able to reach Home Assistant from where it is. If you aren't at home, the app needs an external address. |
| Nothing appears on iOS after you tried it many times | iOS limits how many new cards an app may show in a while, and doesn't tell you. Wait an hour or two. |
| A card is stuck | The phone couldn't reach Home Assistant. The card continues once it can, or disappears if the load is done. Opening the app helps. |
| Updates arrive late | iOS may hold back changes without a sound for a while to save power. The countdown goes on in the meantime. |
| The text is hidden until you unlock an iPhone | Set **Settings** > **Notifications** > **Show Previews** to **Always**. |
| Android shows a plain bar without stages | The stages need Android 16 or later. |
| The log has `live_activity_off` | A newer version of Home Assistant changed something this depends on. Everything else still works. [Please open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues). |

## Coming from the automation of version 1.0

Remove the automation *Laundry Live Activity*, because the two would get in each other's way.
Turn the cards on as shown above, and copy the new automation if you want the notification. Then delete the old entry in
**Settings** > **Devices & services** > **Entities**, where it's shown as unavailable.

## Why it looks the way it does

The Home Assistant app draws both cards, and an integration can only fill in what the app offers. On Android it can divide the bar and
put icons on it. On iOS it can't: there is one bar in one color. That's why the iPhone's card has the countdown and the finish time, and
leaves the stages to the [laundry card](card.md) in Home Assistant.

If you want to change something, `live_card.py` decides what the cards show and `live_activity.py` sends them.
