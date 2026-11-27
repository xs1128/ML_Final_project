"""YOLO-World (open-vocabulary detection) and MobileSAM (promptable segmentation), loaded lazily
once per process. Ultralytics treats numpy images as BGR."""
import os
import threading
from pathlib import Path

import numpy as np

WEIGHTS_DIR = Path(os.environ.get("WEIGHTS_DIR", Path.home() / ".cache" / "weights"))

# English prompt → Chinese label shown in the app
VOCAB = {
    "sofa": "沙發", "chair": "椅子", "bed": "床", "crib": "嬰兒床", "table": "桌子", "cabinet": "櫃子",
    "shelf": "層架", "rug": "地毯", "play mat": "遊戲墊", "curtain": "窗簾", "pillow": "枕頭",
    "blanket": "毯子", "lamp": "燈", "storage basket": "收納籃", "high chair": "餐椅", "toy": "玩具",
    "stuffed animal": "絨毛玩具", "ball": "球", "toy blocks": "積木", "stacking rings": "疊疊樂",
    "book": "書", "doll": "娃娃", "toy car": "玩具車", "cup": "杯子", "bottle": "奶瓶／水瓶",
    "bag": "包包", "box": "盒子",
}
CLASSES = list(VOCAB)

_lock = threading.Lock()
_models: dict = {}


def _device() -> int | str:
    import torch
    return 0 if torch.cuda.is_available() else "cpu"


def _get():
    with _lock:
        if not _models:
            from ultralytics import SAM, YOLOWorld
            WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
            world = YOLOWorld(str(WEIGHTS_DIR / "yolov8s-worldv2.pt"))
            world.set_classes(CLASSES)
            _models["world"] = world
            _models["sam"] = SAM(str(WEIGHTS_DIR / "mobile_sam.pt"))
            _models["device"] = _device()
        return _models


def detect(rgb: np.ndarray, conf: float = 0.05, max_det: int = 20) -> list[dict]:
    """Returns [{box: [x1,y1,x2,y2] px, label, label_en, score}] sorted by score."""
    m = _get()
    with _lock:
        r = m["world"].predict(rgb[..., ::-1].copy(), conf=conf, iou=0.5, agnostic_nms=True,
                               max_det=max_det, device=m["device"], verbose=False)[0]
    out = []
    for cls, score, box in zip(r.boxes.cls.tolist(), r.boxes.conf.tolist(), r.boxes.xyxy.tolist()):
        en = CLASSES[int(cls)]
        out.append({"box": [float(v) for v in box], "label": VOCAB[en], "label_en": en, "score": float(score)})
    return sorted(out, key=lambda d: -d["score"])


def segment_boxes(rgb: np.ndarray, boxes: list[list[float]]) -> list[np.ndarray]:
    if not boxes:
        return []
    m = _get()
    with _lock:
        r = m["sam"](rgb[..., ::-1].copy(), bboxes=boxes, device=m["device"], verbose=False)[0]
    return [mk.astype(bool) for mk in r.masks.data.cpu().numpy()]


def segment_points(rgb: np.ndarray, points: list[list[float]]) -> list[np.ndarray]:
    """One mask per positive point (each point is a separate object)."""
    m = _get()
    masks = []
    for x, y in points:
        with _lock:
            r = m["sam"](rgb[..., ::-1].copy(), points=[[x, y]], labels=[1], device=m["device"], verbose=False)[0]
        if r.masks is not None and len(r.masks.data):
            masks.append(r.masks.data[0].cpu().numpy().astype(bool))
    return masks
