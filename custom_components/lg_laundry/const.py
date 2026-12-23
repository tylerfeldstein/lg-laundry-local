DOMAIN = "lg_laundry"
CONF_API_SERVER = "api_server"
CONF_MQTT_SERVER = "mqtt_server"
CONF_MQTT_HOST = "mqtt_host"
CONF_MQTT_PORT = "mqtt_port"
CONF_HTTPS_PORT = "https_port"
CONF_CA_DIR = "ca_dir"
CONF_APPLIANCES = "appliances"
CONF_MODEL = "model"
CONF_LIVE_ACTIVITY = "live_activity"
CONF_OPEN = "open"
CONF_SETTINGS = "settings"  # in the entry's options: what the setup tool chose, as in configuration.yaml

# Not 8883 or 8884: the Mosquitto app for Home Assistant takes both, whether or not it uses them.
DEFAULT_MQTT_PORT = 8886
DEFAULT_HTTPS_PORT = 443


MODEL_FILES = "lg_laundry_models"  # the user's model files, in the configuration folder


def signal(did: str) -> str:
    """Dispatcher signal sent when an appliance's status changes."""
    return f"{DOMAIN}_{did}"


def layout_signal(did: str) -> str:
    """Dispatcher signal sent when it is known (or changes) how to read an appliance, and so which settings it has."""
    return f"{DOMAIN}_{did}_layout"
