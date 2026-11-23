"""Exploratory analysis of the client's photo-level colour labels.

Reproduces the numbers in docs/app-design-analysis.md §3:
  * near-duplicate images across object IDs, and test–retest agreement of their labels
  * how well measured chroma separates "neutral-only" from "has a chromatic colour" labels (ROC)
  * hue of the most chromatic cluster per colour name

No masks or white balance are available yet, so the centre 50% of each photo is used.

Usage (inside the container):
  docker compose -f docker/compose.yaml run --rm api \
      python experiments/eda_labels.py "data/照片標註_<id>_<timestamp>"
Outputs go to data/eda/ (git-ignored: thumbnails contain the original photos).
"""
import argparse
import collections
import csv
import json
from pathlib import Path

import numpy as np
from PIL import Image
from skimage.color import rgb2lab
from sklearn.cluster import KMeans
from sklearn.metrics import roc_auc_score, roc_curve

NEUTRAL = {"白", "灰", "黑", "米色", "棕"}


def open_oriented(path: Path) -> Image.Image:
    """Apply the EXIF orientation by hand (some exports carry malformed EXIF that exif_transpose rejects)."""
    im = Image.open(path)
    rot = {3: Image.ROTATE_180, 6: Image.ROTATE_270, 8: Image.ROTATE_90}.get(im.getexif().get(0x0112, 1))
    im = im.convert("RGB")
    return im.transpose(rot) if rot is not None else im


def photo_features(path: Path) -> dict:
    im = open_oriented(path)
    im.thumbnail((400, 400))
    a = np.asarray(im) / 255.0
    h, w = a.shape[:2]
    lab = rgb2lab(a[h // 4: 3 * h // 4, w // 4: 3 * w // 4]).reshape(-1, 3)
    C = np.hypot(lab[:, 1], lab[:, 2])
    km = KMeans(4, n_init=3, random_state=0).fit(lab[::3])
    share = np.bincount(km.labels_, minlength=4) / len(km.labels_)
    centers = km.cluster_centers_
    dominant = centers[np.argmax(share)]
    big = [c for c, s in zip(centers, share) if s > 0.1]
    vivid = max(big, key=lambda c: np.hypot(c[1], c[2]))
    return {
        "C_mean": float(C.mean()),
        "C_p90": float(np.percentile(C, 90)),
        "L_mean": float(lab[:, 0].mean()),
        "dom_C": float(np.hypot(dominant[1], dominant[2])),
        "vivid_hue": float(np.degrees(np.arctan2(vivid[2], vivid[1])) % 360),
        "vivid_C": float(np.hypot(vivid[1], vivid[2])),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("dataset", type=Path, help="folder with labels.csv, dataset.json, images/")
    ap.add_argument("--out", type=Path, default=Path("data/eda"))
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    rows = list(csv.DictReader(open(args.dataset / "labels.csv", encoding="utf-8-sig")))
    recs = []
    for r in rows:
        f = photo_features(args.dataset / "images" / r["照片檔名"])
        f.update(file=r["照片檔名"], object_id=r["物品編號"], name=r["物體名稱"],
                 colors=[c for c in r["顏色"].split(";") if c], lighting=r["拍攝光源"])
        recs.append(f)

    # near-duplicates: identical pixel statistics (re-encoded copies have different sha256)
    key = lambda f: (round(f["C_mean"], 1), round(f["C_p90"], 1), round(f["L_mean"], 1))
    groups = collections.defaultdict(list)
    for f in recs:
        groups[key(f)].append(f)
    for gi, members in enumerate(groups.values()):
        for f in members:
            f["dup_group"] = gi
    dups = [g for g in groups.values() if len(g) > 1]
    print(f"photos {len(recs)}, distinct images {len(groups)}, duplicate groups {len(dups)}")

    pairs = exact = 0
    jac = []
    for g in dups:
        for i in range(len(g)):
            for j in range(i + 1, len(g)):
                a, b = set(g[i]["colors"]), set(g[j]["colors"])
                pairs += 1
                exact += a == b
                jac.append(len(a & b) / len(a | b))
    if pairs:
        print(f"test-retest: exact {exact}/{pairs} ({exact / pairs:.0%}), mean Jaccard {np.mean(jac):.2f}")

    uniq = [g[0] for g in groups.values()]
    y = np.array([0 if all(c in NEUTRAL for c in f["colors"]) else 1 for f in uniq])
    print(f"neutral-only {int((y == 0).sum())}, chromatic {int(y.sum())} (distinct images)")
    for k in ["C_mean", "C_p90", "dom_C"]:
        s = np.array([f[k] for f in uniq])
        fpr, tpr, thr = roc_curve(y, s)
        j = np.argmax(tpr - fpr)
        print(f"  {k:6s} AUC {roc_auc_score(y, s):.3f}  threshold≈{thr[j]:.1f}  TPR {tpr[j]:.2f} FPR {fpr[j]:.2f}")

    by_name = collections.defaultdict(list)
    for f in uniq:
        chrom = [c for c in f["colors"] if c not in NEUTRAL]
        if len(chrom) == 1:
            by_name[chrom[0]].append(f)
    print("most-chromatic-cluster hue by single chromatic label:")
    for name, fs in sorted(by_name.items(), key=lambda kv: np.median([f["vivid_hue"] for f in kv[1]])):
        print(f"  {name:3s} n={len(fs):2d} hues={sorted(round(f['vivid_hue']) for f in fs)} "
              f"median C={np.median([f['vivid_C'] for f in fs]):.0f}")

    json.dump(recs, open(args.out / "features.json", "w"), ensure_ascii=False, indent=1)
    print(f"wrote {args.out / 'features.json'}")


if __name__ == "__main__":
    main()
