"""Manual smoke test for VLM_MODE=agy (run inside the vlm container; not part of the app)."""
import json
import time
from pathlib import Path

from PIL import Image

from vlm.backends import make_backend

b = make_backend()
print("ready:", b.ready, "| error:", b.error, "| model:", b.model_name)
print("settings:", json.loads((Path.home() / ".gemini/antigravity-cli/settings.json").read_text()))
t = time.time()
try:
    out = b.generate(Image.new("RGB", (64, 64), "red"), "只輸出 JSON。", '這張圖是什麼顏色？輸出 {"summary": "..."}')
    print(f"OK after {time.time() - t:.0f}s:", out[:300])
except Exception as e:  # noqa: BLE001
    print(f"generate -> {type(e).__name__} {getattr(e, 'status', '')} after {time.time() - t:.0f}s: {str(e)[:300]}")
