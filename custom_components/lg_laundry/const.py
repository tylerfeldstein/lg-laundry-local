DOMAIN = "lg_laundry"
CONF_API_SERVER = "api_server"
CONF_MQTT_SERVER = "mqtt_server"
CONF_CA_DIR = "ca_dir"
CONF_APPLIANCES = "appliances"
CONF_MODEL = "model"


def signal(did: str) -> str:
    """Dispatcher signal sent when an appliance's status changes."""
    return f"{DOMAIN}_{did}"
