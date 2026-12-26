# Model files

A model file says what the bytes of one model's status record mean. The integration's are in
`custom_components/lg_laundry/appliances/models/`. Your own go in `lg_laundry_models/` in Home Assistant's configuration
folder: they are read at start, win over the integration's, and stay through updates. The
[setup app](../other-models.md) writes them, and they can be written by hand:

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

A mistake in a file of yours is in the log as `model_file_unusable`, with the reason. If its `size` isn't that of the machine's
records, the file isn't used, and the log has `model_file_unfit` with both sizes. After a change by hand, restart Home
Assistant.
