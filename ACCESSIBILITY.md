# Accessibility

You should be able to set up your machines and follow your laundry however you use your computer or phone. This page says what is there
for that, where it falls short, and how to tell me about something that is in your way.

The measure is [WCAG 2.2](https://www.w3.org/TR/WCAG22/), level AA.

## What is there

**The setup app**

- Text has a contrast of at least 4.5 to 1, and the edges of fields and the focus ring 3 to 1, in the light and the dark look. A
  test measures every pair of colors.
- A state always has an icon of its own shape and words, so color never says anything alone.
- You can go through it with the keyboard. You see where you are, and a link at the top jumps past the navigation.
- Buttons, fields and choices are at least 44 pixels high.
- With reduced motion turned on in your system, the washer stands still.
- What you typed is still there after the page is loaded again.

**In Home Assistant**

- Everything on the machine's display is also an entity with words and numbers. You can read those with a screen reader, have them
  spoken, or use them in an automation, without the card.
- The moving card stands still if reduced motion is turned on.
- A paused machine has a dashed ring, so its color isn't the only sign. With **Picture only**, a screen reader reads what the
  machine is doing.

**The guides** describe their pictures in words.

## Where it falls short

- The card shows a lot in its 3D picture, such as the drum and the color of the ring, and the picture has no description. The
  [entities](docs/reference.md) have the same information as text.
- The setup app and the integration are only in English.
- The setup needs you to press buttons on the machine and look at its display. How well that works depends on the machine.

## Tell me about a barrier

[Open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new/choose) and say what you wanted to do, where you got stuck,
and what you use, such as VoiceOver on a Mac or a keyboard in Firefox. If you'd rather not write in public, use the Contact page of
[tylerfeldstein.us](https://tylerfeldstein.us). A barrier counts as a fault, like a wrong time on the card does.
