"""Per-object colour analysis on a mask: dominant colours → features → conditions → per-stage visibility.

Same model as the browser demo (web/js/mock.js), but on real segmentation masks.
"""
import cv2
import numpy as np
from sklearn.cluster import KMeans

from .color import (chroma, chroma_level, color_name, contrast_ratio, delta_e00, infant_category,
                    is_blue, is_yellow, lab_to_hex, relative_luminance)

LEVELS = ["low", "mid", "high"]


def dominant_colors(labs: np.ndarray, k: int = 6, max_samples: int = 3000, merge_de: float = 10,
                    min_ratio: float = 0.05) -> list[dict]:
    """k-means in Lab, merge clusters closer than ΔE00 `merge_de`, keep clusters ≥ `min_ratio`."""
    rng = np.random.default_rng(0)
    if len(labs) > max_samples:
        labs = labs[rng.choice(len(labs), max_samples, replace=False)]
    k = max(1, min(k, len(np.unique(np.round(labs), axis=0))))
    km = KMeans(n_clusters=k, n_init=2, random_state=0).fit(labs)
    counts = np.bincount(km.labels_, minlength=k)
    clusters = sorted(([c, n] for c, n in zip(km.cluster_centers_, counts) if n > 0), key=lambda t: -t[1])
    merged: list[list] = []
    for c, n in clusters:
        for m in merged:
            if delta_e00(m[0], c) < merge_de:
                m[0] = (m[0] * m[1] + c * n) / (m[1] + n)
                m[1] += n
                break
        else:
            merged.append([c.copy(), n])
    total = sum(n for _, n in merged)
    out = [{"lab": c, "ratio": n / total} for c, n in merged if n / total >= min_ratio]
    return sorted(out, key=lambda d: -d["ratio"])


def babyview_params(table: list[dict], month: float) -> dict:
    keys = ["acuity", "a_scale", "b_scale", "chroma_threshold", "contrast"]
    if month <= table[0]["month"]:
        return table[0]
    for a, b in zip(table, table[1:]):
        if month <= b["month"]:
            t = (month - a["month"]) / (b["month"] - a["month"])
            return {"month": month, **{k: a[k] + (b[k] - a[k]) * t for k in keys}}
    return table[-1]


def stage_visibility(stage: dict, colors: list[dict], cr: float, table: list[dict]) -> str:
    """Share of the object that keeps enough chroma after the stage's colour-vision limits,
    or enough luminance contrast (see docs/technologies.md §5.4)."""
    p = babyview_params(table, stage["min"])

    def eff(c):
        _, a, b = c["lab"]
        return float(np.hypot(a * p["a_scale"], b * p["b_scale"])) - p["chroma_threshold"]

    area = lambda thr: sum(c["ratio"] for c in colors if eff(c) >= thr)
    by_chroma = 2 if area(25) >= 0.2 else 1 if area(8) >= 0.2 else 0
    cr_eff = 1 + (cr - 1) * p["contrast"]
    by_lum = 2 if cr_eff >= 3 else 1 if cr_eff >= 1.8 else 0
    return LEVELS[max(by_chroma, by_lum)]


def ring_mask(mask: np.ndarray) -> np.ndarray:
    """Band around the object used as its local background."""
    r = int(max(5, 0.25 * np.sqrt(mask.sum())))  # ≈ 0.45 × radius for a round object
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    return cv2.dilate(mask.astype(np.uint8), kernel).astype(bool) & ~mask


def analyze_region(lab_img: np.ndarray, lin_img: np.ndarray, mask: np.ndarray, config: dict) -> dict:
    """Colour analysis of one object.

    lab_img: H×W×3 CIELAB; lin_img: H×W×3 linear RGB; mask: H×W bool.
    """
    T = config["thresholds"]
    inner = cv2.erode(mask.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
    if inner.sum() < 50:
        inner = mask
    labs = lab_img[inner]
    C = chroma(labs)

    colors = dominant_colors(labs)
    for c in colors:
        cc = float(chroma(c["lab"]))
        c.update(hex=lab_to_hex(c["lab"]), name=color_name(c["lab"]),
                 chroma_level=chroma_level(cc, T["low_chroma"], T["vivid"]),
                 infant_category=infant_category(c["lab"], T["infant_category_min_chroma"]))

    ring = ring_mask(mask)
    has_ring = ring.sum() > 20
    lum_in = relative_luminance(lin_img[inner].mean(axis=0))
    lum_bg = relative_luminance(lin_img[ring].mean(axis=0)) if has_ring else lum_in
    cr = contrast_ratio(lum_in, lum_bg)
    bg_lab = lab_img[ring].mean(axis=0) if has_ring else colors[0]["lab"]
    bg_de = delta_e00(colors[0]["lab"], bg_lab)

    chroma_main = float(np.percentile(C, 80))
    area_ratio = float(mask.sum() / mask.size)
    Cof = lambda c: float(chroma(c["lab"]))
    vivid_area = sum(c["ratio"] for c in colors if Cof(c) >= T["vivid"])
    chromatic = [c for c in colors if Cof(c) >= T["infant_category_min_chroma"]]

    conditions = []
    if chroma_main < T["low_chroma"]:
        conditions.append("low_chroma")
    if vivid_area >= 0.2:
        conditions.append("vivid")
    if vivid_area >= 0.5 and area_ratio >= 0.1:
        conditions.append("vivid_large")
    if any(is_blue(c["lab"]) for c in chromatic):
        conditions.append("blue")
    if any(is_blue(c["lab"]) or is_yellow(c["lab"]) for c in chromatic):
        conditions.append("blue_yellow")
    if has_ring and chroma_main < T["low_chroma"] and float(chroma(bg_lab)) < T["low_chroma"] \
            and bg_de < T["close_delta_e"]:
        conditions.append("close_low_chroma")
    if has_ring and bg_de < T["close_delta_e"] and cr < T["low_luminance_contrast"]:
        conditions.append("low_bg_contrast")

    visibility = {s["id"]: stage_visibility(s, colors, cr, config["babyview"]) for s in config["stages"]}
    return {
        "colors": [{**c, "lab": [round(float(v), 2) for v in c["lab"]], "ratio": round(float(c["ratio"]), 4)}
                   for c in colors],
        "features": {
            "chroma_main": round(chroma_main, 2),
            "chroma_mean": round(float(C.mean()), 2),
            "chroma_p90": round(float(np.percentile(C, 90)), 2),
            "high_chroma_ratio": round(float((C > 30).mean()), 4),
            "n_colors": len(colors),
            "object_bg_delta_e": round(bg_de, 2),
            "contrast_ratio": round(float(cr), 3),
            "area_ratio": round(area_ratio, 4),
        },
        "conditions": conditions,
        "visibility": visibility,
    }
