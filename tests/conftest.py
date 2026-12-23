"""Makes the parts of the integration without Home Assistant imports (protocol, certs, server) importable as
`lg_laundry.<module>`, without running the integration's __init__.py, which needs Home Assistant."""

from pathlib import Path
import sys
import types

package = types.ModuleType("lg_laundry")
package.__path__ = [str(Path(__file__).resolve().parent.parent / "custom_components/lg_laundry")]
sys.modules["lg_laundry"] = package
sys.path.insert(0, str(Path(__file__).resolve().parent))
