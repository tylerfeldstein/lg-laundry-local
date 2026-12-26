# Adding a model

People work out the codes of their machine in the [setup app](../other-models.md) and offer the result as a pull request. It is one new
or changed file in `custom_components/lg_laundry/appliances/models/`. This page is about what to do with it.

## What is in an offered file

The setup app writes only what someone named or confirmed at the machine:

| In the file | Means |
|---|---|
| `fields` | Settings whose names were entered or checked. A name that was only taken from a similar model isn't there |
| `"extends"`, and `null` in `fields` | The status and the times are where the similar model has them. All of its settings that nobody confirmed are taken away |
| `samples` | Records from the machine that have every confirmed code between them, and what each says |
| `notes` | What isn't certain, see below |
| `name`, or the end of `source` | The model on the machine's sticker |

Home Assistant can't read a machine without its status and its time, so those are in the file even if nobody confirmed them. They then come
from a similar model. The setup app writes these sentences into `notes`:

| It says | It means |
|---|---|
| Of the states, only Idle 0x01 was confirmed on the machine. The others are those of ... | The names of the other states may be wrong |
| Nobody compared these with the machine: remaining, total, overrides. | The time that is left, the length of the cycle, or a state that several bytes tell together may be read from the wrong place. Ask what the display showed for one of the samples |
| Codes without a name: course 0x12. | The machine sent it, and its owner couldn't say what it is |
| Found with few answers: course. | The place fits everything that was said, but that wasn't much. A sample more would help |

A later offer for the same model keeps such a sentence until its owner has confirmed what it is about. You can delete one that you have
settled yourself.

If the integration has a file for the model already, the offered one is that file with the additions. The names, keys and codes you gave
in the meantime stay, also if the owner's own file still has the old ones. A code goes only if the owner said that it is wrong. The app
can only keep what its own copy of the project has, though. Someone who downloaded it before you added something offers a file without that.

## Check it

1. Get the file. Download it from the pull request, or fetch its branch, with the number of the pull request in place of `12`:

   ```bash
   git fetch https://github.com/tylerfeldstein/lg-laundry-local pull/12/head:model-12
   git switch model-12
   ```

2. Make sure that the pull request changes nothing but files in `appliances/models/`. Look at anything else as you would at any code from a
   stranger, before you run something on that branch.
3. Run the check, which needs nothing but Python. It takes a downloaded file from anywhere, as long as it has its name. On a branch it
   compares the file with the one in your `main`, so bring that up to date first:

   ```bash
   python3 dev/check-model.py custom_components/lg_laundry/appliances/models/RX_EXAMPLE_US.json
   ```

What it lists under **Wrong** has to be corrected before you merge, and makes it end with exit code 1:

| It says | Do this |
|---|---|
| It can't be used | The reason comes after it, such as a byte that the record doesn't have. [Model files](model-files.md) describes the format |
| It has to be called ... | Rename the file after its first model |
| ... is also in another file | A model can be in one file only. If its owner found something different, take it out of `models` in the older file. If not, add what is new to the older one, and leave the new file out |
| Sample 3: course is ... but is read as ... | The file was changed after it was made, or two people disagree. Ask in the pull request what the display showed |
| ... is heavy_duty | The integration has this name under another key. Use that one |
| ... looks like it has an address in it | Take it out. The branch and its history are public already, so also tell the person who sent it |
| ... goes on for 9000 characters | A text that long isn't something the setup app writes. Shorten it |
| "request" would be sent to the machine | An offered file never needs this. Take it out, unless you know that the machine only answers to it |
| "unlisted" lets the machines of other people be read with it | Take it out, see [Decide](#decide) |
| status: the integration works that out itself | Take the setting out, or give it another key |

Under **To do** is what only you can decide or add:

- **New names.** A course that the integration doesn't have yet, such as `Nonna's Quilt`, works as it is, but it can't be translated. Give it
  a key, such as `nonnas_quilt`, in the file and in its samples, and add the key with its name to `translations/en.json`. A name that only
  makes sense in one home doesn't belong in the integration.
- **New settings.** Add the key with its kind to `appliances/settings.py`, its name to `translations/en.json`, and its icon to `ICONS` in `sensor.py`,
  or in `binary_sensor.py` if it is on or off. Then take `name` out of the file.
- **Two settings in the same byte.** One of them was probably found by chance. The samples show which one always fits.
- **What it takes away.** The file in the project has something that this one doesn't, such as a course that was added after the person
  downloaded the setup app. Put it back, unless they saw at their machine that it is wrong. If the check says that it couldn't compare the
  two, look through the removed lines of the pull request yourself.
- **The time remaining.** No sample shows it, so nobody has compared it with the display. Ask for it.
- **Something that is new or different**, such as `ignore`, `overrides` or `record`. This changes more than the names of codes, for example
  which records are passed over. Make sure that the machine needs it.
- **The list of models** in [Add your model](../other-models.md#models-with-a-file).

Then it shows what the file reads, which of those codes a sample proves, and what would change in the file that is there.

## Decide

The check can't tell whether a name is right. These questions help:

- Do the names fit together? Courses usually have neighboring codes in the order of the dial, and related models often have the same ones.
- Is a code in the wrong place? If one course has the code that a related model uses for its neighbor, an answer may have been given one
  position too early.
- Are there enough samples? A setting with only one value in them could be anywhere. Ask for the others.
- Is it the same as on another model? If all of it is, add the model to `models` in that file, and keep the samples.

Leave out what you aren't sure of, rather than the whole file. A code without a name shows as unknown, and the next owner can name it. A
wrong one is shown to everybody.

`unlisted`, which lets machines without a file be read like this one, isn't something to add for a single machine. It needs at least two
different models that turned out to be alike.

## Finish

Run the tests on your computer:

```bash
python3 -m pytest -q tests/unit
cd setup-tool && npx vitest run
```

They read every sample of every file, and fail if a name isn't in the translations. Then merge the pull request, and thank the person.
Their own file in `lg_laundry_models` still wins in their Home Assistant. Once they have the version with yours, the setup app tells them,
and **Use the new file** changes over and keeps the names they gave.

`python3 dev/check-model.py` without a file checks all of the integration's.

## If someone only sends a file in an issue

If it is a model file from the setup app, save it under its own name, and go on as above. In the commit, name the person as they ask
to be named, or not at all.

A file that ends in `-unfinished.json` isn't a model file. The setup app makes it if it can't find the time or the status of a machine. It has:

- `samples`: every name that the owner gave, with the record the machine sent at that moment. A time is in minutes
- `found`: the settings whose place is known, with their bytes
- `records`: up to 300 more records in the order in which they came

Usually the machine writes its time in a way that the integration can't read yet, such as in seconds. Put the `remaining` of the samples
next to their records, and look for the bytes that go along with it. If there is a new way to read a number, it goes into `NUMBERS` in
`appliances/models.py`, and into `src/decoding/` of the setup app.

A diagnostics file has only what the machine sent, without what its display showed. It is enough to see the size of the record and
which bytes change, and to find a related model. For the names, ask the owner to go through the dial in the setup app. [The protocol
notes](protocol.md#mapping-a-new-model-or-code) say how to read a recording by hand.
