"""Beyond Beige Babies — API entry point.

Only the health endpoint exists for now; the pipeline modules
(detect / segment / color / features / classify / babyview) are planned in PLAN.md §3–4.
"""

import torch
from fastapi import FastAPI

app = FastAPI(title="Beyond Beige Babies API", version="0.1.0")


@app.get("/api/health")
def health() -> dict:
    cuda = torch.cuda.is_available()
    return {
        "status": "ok",
        "torch": torch.__version__,
        "cuda": cuda,
        "device": torch.cuda.get_device_name(0) if cuda else "cpu",
    }
