# Model files

A model file says what the bytes of one model's status record mean. The integration's are in
`custom_components/lg_laundry/appliances/models/`. Your own go in `lg_laundry_models/` in Home Assistant's configuration
folder: they are read at start, win over the integration's, and stay through updates. The
[setup app](../other-models.md) writes them, and they can be written by hand. [Adding a model](adding-a-model.md) is about
checking a file that someone offers, and taking it into the integration.


```json
{
  "models": ["RX_EXAMPLE_US"],
  "name": "LG example dryer",
  "kind": "dryer",
  "size": 26,
  "state": {"at": 2, "values": {"0x00": "off", "0x21": "idle", "0x31": "drying", "0x40": "done"}},
  "remaining": {"at": 4, "as": "h:m"},
  "total": {"at": 6, "as": "h:m"},
  "fields": {
    "course": {"at": 9, "values": {"0x03": "normal", "0x09": "Nonna's Quilt"}},
    "wrinkle_care": {"at": 14, "bit": "0x10"},
    "water_level": {"name": "Water level", "at": 15, "mask": "0xF0"}
  }
}
```

`at` counts the bytes of the record from 0. The record is what follows its two-byte length in the message
([protocol.md](protocol.md)); in the diagnostics file it is under `records`.

| Key | Is |
|---|---|
| `models` | The ThinQ models it is for, as on the device page |
| `kind` | `washer` or `dryer` |
| `size` | The bytes in a record. A record of another size isn't read |
| `state` | Where the state is and what each code means. The states are listed in [reference.md](../reference.md#states) |
| `remaining`, `total` | The time left and the length of the cycle, in minutes. `total` may be left out |
| `fields` | The settings |
| `extends` | Another model file of the integration, by name without `.json`; this one then has only what differs. `null` removes a field |
| `overrides` | A state told by several bytes: `[{"state": "delayed", "when": [{"at": 5, "is": "0x12"}]}]` |
| `ignore` | Records that say nothing, in hex, with `??` for any byte |
| `record` | Where the status is in a message of a form that the integration doesn't know, see [below](#messages-of-another-form) |
| `samples` | Records of a real machine and what they say, see [below](#samples) |
| `silent_when_off` | `true` if the machine doesn't answer while it is off |
| `name`, `source`, `notes` | For people |
| `request`, `unlisted` | Only in the integration's files: what to ask the machine for its status with; whether models without a file and with records of this size are read with this one, `all` or only the `state` and times |

A field has `at` and one of these:

| Key | Is |
|---|---|
| `values` | The codes and what they mean: all texts, or all numbers. `"mask": "0xF0"` takes part of the byte, moved down |
| `bit` | One bit, for something that is on or off. `"inverted": true` if it is off when the bit is set |
| `not` | On unless the byte has this value |
| `as` | A number: `number` (one byte, the default), `signed`, `h:m` (hours, then minutes), `be16` (high byte first), `le16` (low byte first) |

and may have

| Key | Is |
|---|---|
| `when` | Conditions like those of `overrides`; otherwise the value is unknown |
| `first` | Another byte that wins when it isn't 0, for a downloaded course |
| `name` | What to call a setting that the integration has no name for. Needed for those |
| `unit` | `min` or `Wh` |

The settings with a name of their own are in `appliances/settings.py`, and their values in `translations/en.json`. A value
that isn't there, such as `Nonna's Quilt`, is shown as it is.

In the integration's files, a setting can't be called like something every machine has: `status`, `state`, `remaining`, `total`,
`cycle_time`, `progress`, `finishes_at`, or `running`. In your own file it can, and the entity then gets a number at the end of its name.

## Samples

A file can bring its own proof: records that the machine sent, and what was on its display at the time.

```json
"samples": [
  {
    "data": "00002100000a0000000300000000100000000000000000000000",
    "reads": {"state": "idle", "remaining": 10, "course": "normal", "wrinkle_care": true}
  }
]
```

`data` is a whole record in hex, with as many bytes as `size` says. `reads` has the values as the file has them, so `normal` and not
"Normal", and `true` or `false` for something that is on or off. `state`, `remaining`, and `total` can be in it too. It only has
what someone confirmed at the machine. Whatever isn't in `reads` is something nobody vouches for.

The integration checks that the samples have the right form, and doesn't use them for anything else. The tests read each one with
its file and compare. So if a file is changed later, and a machine that was right before isn't any more, a test fails.

A file doesn't inherit the samples of the one it `extends`, because those are from another machine.

## Messages of another form

The integration finds the status record by itself in every form that is known so far ([protocol.md](protocol.md)). For a machine that
wraps it in another way, the file can say where it is:

```json
"record": {"starts": "30 0A", "at": 13}
```

`starts` is how such a message begins, in hex, with `??` for any byte. `at` is where the record starts in it. Both count from the first byte
after `AA` and the length, or from the first byte of all if the message isn't in such a frame. It goes on for `size` bytes, as the file says. `length`, the bytes of the whole message, tells it from
others that begin alike. If the status comes in several forms, `record` is a list of these.

## Mistakes

A mistake in a file of yours is in the log as `model_file_unusable`, with the reason. If its `size` isn't that of the machine's
records, the file isn't used, and the log has `model_file_unfit` with both sizes. After a change by hand, restart Home
Assistant.

If you save something for the same model in the setup app after that, it makes a new file, and yours is kept next to it as
`<model>.json.old`. An older version of LG Laundry doesn't keep it.

To see what is wrong before that, run `python3 dev/check-model.py mine.json`. It needs nothing but Python.
