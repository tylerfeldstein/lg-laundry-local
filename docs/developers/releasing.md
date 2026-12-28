# Versions and releases

## Release or only a push

The version belongs to the integration, `custom_components/lg_laundry`. It tells Home Assistant and HACS that there is something to
update, so a release is only for a change that people get through that update.

| What changed | What to do |
|---|---|
| The integration or its card | A release with a new version |
| Only the setup app, the guides, or the tools and tests | Push to `main`, without a new version. People download the setup from `main`, so they get it right away |
| The integration too, but nobody would notice, such as a comment | Push to `main`. It goes out with the next release |

## Which number goes up

A version has three numbers, such as 1.1.1. What the release means for the people who install it decides which one goes up:

| Number | It goes up when | Example |
|---|---|---|
| The last: 1.1.0 → **1.1.1** | What is already there gets better: a fix, a nicer look, one more setting or detail, another model file | The card shows when a load ended |
| The middle: 1.1.1 → **1.2.0** | LG Laundry can do something big that it couldn't do before | A new kind of machine, or a new app |
| The first: 1.2.0 → **2.0.0** | People have to change something themselves after the update, or something stops working for them: a renamed entity or setting, a removed feature, a newer Home Assistant than before | The card's `prefix` gets another name |

- Look for the first number, then for the middle one. If neither fits, it's the last one. If you hesitate between the middle and the
  last, take the last.
- Only the largest change in the release counts. Ten fixes and one new kind of machine make 1.2.0.
- The numbers behind the one that goes up start again at 0.
- A number can be larger than 9: 1.1.10 comes after 1.1.9.
- The version goes up once for each release, not with each change. Between two releases, `main` keeps the number of the last one.
- A published version is never changed or used again. If something is wrong with it, the next one fixes it.

## Make a release

1. See what has changed in the integration since the last release, and choose the number:

   ```bash
   git log --oneline "$(git describe --tags --abbrev=0)"..main -- custom_components
   ```

2. Run the tests in [Contributing](../../CONTRIBUTING.md#change-the-code) that fit the changes. If the card's drawing changed, also look
   at it in Safari on an iPhone or in the iOS Simulator, and make its pictures again (`dev/pictures.mjs` and `dev/moving.mjs`).
3. Set `version` in [manifest.json](../../custom_components/lg_laundry/manifest.json). It's the only place that has the number. Commit
   it with the number as the message.
4. Tag that commit with the plain number, without a `v`, and push both:

   ```bash
   git tag 1.1.1
   git push github main 1.1.1
   ```

5. Publish a release with the same number as its title. Home Assistant shows its notes in the update window, and HACS offers the
   update because of it. A push alone changes nothing for those who have it installed.

   ```bash
   gh release create 1.1.1 --verify-tag --title 1.1.1 --notes-file notes.md
   ```

6. Check that the release says **Latest**, and that the manifest at the tag has the same number.

The notes are for the people who use LG Laundry: what they'll notice, in plain words, grouped if there's a lot. For a new first number,
what they have to do comes before everything else. Otherwise, say that they don't have to change anything.
