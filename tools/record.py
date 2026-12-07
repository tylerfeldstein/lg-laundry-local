"""Record an appliance's status frames from your MQTT broker, read-only (it never publishes).

    pip install paho-mqtt
    python3 tools/record.py --broker 192.168.1.10 --user homeassistant --uuid <appliance uuid> --out washer.jsonl

The password is asked for (hidden), or read from MQTT_PASSWORD. Run it while Home Assistant's lg_laundry is up: the
appliance only reports after lg_laundry has answered its registration, and the dryer only when asked (lg_laundry asks
every 30 s). Each line is {"t": seconds since the start, "data": "<AABB frame hex>"}, the format of tests/fixtures;
other messages are logged by command name only ({"t": ..., "cmd": "req_timesync"}), never their payload, since that
carries the appliance's id. Then read it with tools/show.py.
"""

from __future__ import annotations

import argparse
import getpass
import json
import os
import time

import paho.mqtt.client as mqtt

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("--broker", required=True)
parser.add_argument("--port", type=int, default=1883)
parser.add_argument("--user", default="homeassistant")
parser.add_argument("--uuid", required=True, help="the appliance's uuid (its MQTT client id)")
parser.add_argument("--out", required=True)
args = parser.parse_args()
password = os.environ.get("MQTT_PASSWORD") or getpass.getpass(f"MQTT password for {args.user}: ")

start = time.time()
last: dict[str, str] = {}


def write(row: dict) -> None:
    with open(args.out, "a") as f:
        f.write(json.dumps({"t": round(time.time() - start, 1), **row}) + "\n")


def on_connect(client, _userdata, _flags, reason, _props=None):
    client.subscribe(f"$aws/rules/clip_http_action_rule/clip/devices/{args.uuid.lower()}/message", qos=0)
    print("connected:", reason, "- recording to", args.out, "(Ctrl-C to stop)", flush=True)


def on_message(_client, _userdata, msg):
    try:
        message = json.loads(msg.payload.rstrip(b"\0"))
    except ValueError:
        return
    data = message.get("data")
    if message.get("cmd") != "device_packet" or not isinstance(data, str):
        write({"cmd": message.get("cmd")})
        return
    if last.get("data") == data:  # the washer repeats each frame several times
        return
    last["data"] = data
    write({"data": data})


client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"lg-laundry-recorder-{int(start)}")
client.username_pw_set(args.user, password)
client.on_connect, client.on_message = on_connect, on_message
client.connect(args.broker, args.port)
try:
    client.loop_forever()
except KeyboardInterrupt:
    pass
