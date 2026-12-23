DOMAIN = "lg_laundry"
CONF_API_SERVER = "api_server"
CONF_MQTT_SERVER = "mqtt_server"
CONF_MQTT_HOST = "mqtt_host"
CONF_MQTT_PORT = "mqtt_port"
CONF_HTTPS_PORT = "https_port"
CONF_CA_DIR = "ca_dir"
CONF_APPLIANCES = "appliances"
CONF_MODEL = "model"

# Not 8883 or 8884: the Mosquitto app for Home Assistant takes both, whether or not it uses them.
DEFAULT_MQTT_PORT = 8886
DEFAULT_HTTPS_PORT = 443


def signal(did: str) -> str:
    """Dispatcher signal sent when an appliance's status changes."""
    return f"{DOMAIN}_{did}"
