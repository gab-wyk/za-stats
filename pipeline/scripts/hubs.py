"""Write the job centres the commute step routes to (zastats.commute.HUBS) for the map home,
which routes to the nearest of them live from the picked spot.

  python pipeline/scripts/hubs.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))

from zastats.commute import HUBS  # noqa: E402

out = ROOT / "site" / "public" / "geo" / "hubs.json"
out.write_text(json.dumps([{"name": n, "lat": la, "lon": lo} for n, la, lo in HUBS], separators=(",", ":")))
print(f"{out.name}: {len(HUBS)} hubs")
