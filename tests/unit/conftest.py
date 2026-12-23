"""Makes the parts of the integration without Home Assistant imports (appliances, server)
importable as `lg_laundry.<module>`, without running the integration's __init__.py, which needs Home Assistant."""

from pathlib import Path
import sys
import types

ROOT = Path(__file__).resolve().parents[2]
package = types.ModuleType("lg_laundry")
package.__path__ = [str(ROOT / "custom_components/lg_laundry")]
sys.modules["lg_laundry"] = package
sys.path.insert(0, str(ROOT / "tests/simulator"))
