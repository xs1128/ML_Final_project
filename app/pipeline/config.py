"""Loads web/data/stages.json — the single source of stages, rules, thresholds and baby-view
parameters shared by the browser and the server. Reloaded automatically when the file changes."""
import json
import os
import threading
from pathlib import Path

STAGES_PATH = Path(os.environ.get(
    "STAGES_PATH", Path(__file__).resolve().parents[2] / "web" / "data" / "stages.json"))

_lock = threading.Lock()
_cache: dict = {"mtime": None, "data": None}


def load_config() -> dict:
    mtime = STAGES_PATH.stat().st_mtime
    with _lock:
        if _cache["mtime"] != mtime:
            _cache["data"] = json.loads(STAGES_PATH.read_text(encoding="utf-8"))
            _cache["mtime"] = mtime
        return _cache["data"]


def stage_for(config: dict, age: int) -> dict:
    for s in config["stages"]:
        if s["min"] <= age <= s["max"]:
            return s
    return config["stages"][-1]
