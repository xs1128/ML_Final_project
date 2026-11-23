"""Generate the two synthetic demo photos in web/samples/ (beige vs colourful toys).

  docker compose -f docker/compose.yaml run --rm api python experiments/make_samples.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 960, 720
OUT = Path(__file__).resolve().parents[1] / "web" / "samples"


def shade(rgb, k):
    return tuple(int(max(0, min(255, c * k))) for c in rgb)


def scene(palette, seed=7):
    rng = np.random.default_rng(seed)
    img = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):  # wall + wooden floor
        if y < 470:
            t = y / 470
            col = tuple(int(a + (b - a) * t) for a, b in zip((236, 228, 214), (222, 212, 196)))
        else:
            t = (y - 470) / (H - 470)
            col = tuple(int(a + (b - a) * t) for a, b in zip((206, 186, 158), (186, 164, 134)))
        d.line([(0, y), (W, y)], fill=col)

    shadow = Image.new("L", (W, H), 0)
    sd = ImageDraw.Draw(shadow)
    sd.ellipse([150, 585, 430, 645], fill=110)
    sd.ellipse([520, 600, 860, 660], fill=110)
    sd.ellipse([440, 560, 560, 600], fill=90)
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    img = Image.composite(Image.new("RGB", (W, H), (120, 100, 80)), img, shadow)
    d = ImageDraw.Draw(img)

    # stacking-ring toy
    d.ellipse([170, 560, 410, 620], fill=shade(palette["base"], 0.85))
    d.rectangle([170, 540, 410, 590], fill=palette["base"])
    d.ellipse([170, 515, 410, 565], fill=shade(palette["base"], 1.08))
    d.rounded_rectangle([280, 250, 300, 540], 8, fill=shade(palette["base"], 0.95))
    for i, col in enumerate(palette["rings"]):
        w = 115 - i * 17
        y = 470 - i * 52
        d.ellipse([290 - w, y, 290 + w, y + 70], fill=shade(col, 0.88))
        d.ellipse([290 - w + 6, y - 6, 290 + w - 6, y + 58], fill=col)
        d.ellipse([290 - w + 30, y + 4, 290 - w + 70, y + 20], fill=shade(col, 1.12))
    d.ellipse([268, 222, 312, 266], fill=palette["top"])

    # blocks
    for (x, y, s, col) in [(560, 470, 130, palette["blocks"][0]), (700, 500, 110, palette["blocks"][1]),
                           (600, 360, 110, palette["blocks"][2])]:
        d.polygon([(x, y), (x + s, y), (x + s + 30, y - 25), (x + 30, y - 25)], fill=shade(col, 1.12))
        d.polygon([(x + s, y), (x + s + 30, y - 25), (x + s + 30, y + s - 25), (x + s, y + s)], fill=shade(col, 0.78))
        d.rectangle([x, y, x + s, y + s], fill=col)

    # ball
    d.ellipse([440, 470, 560, 590], fill=shade(palette["ball"], 0.85))
    d.ellipse([446, 474, 548, 576], fill=palette["ball"])
    d.ellipse([470, 490, 500, 515], fill=shade(palette["ball"], 1.15))

    arr = np.asarray(img).astype(np.float32) * np.array([1.0, 0.97, 0.9])  # warm indoor light
    arr += rng.normal(0, 3.0, arr.shape)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))


# cream / greige "Morandi" palette: chroma close to the real beige items in the client data
BEIGE = dict(base=(226, 222, 214), rings=[(240, 238, 232), (220, 216, 208), (202, 198, 190), (234, 231, 224), (212, 208, 200)],
             top=(190, 186, 178), blocks=[(234, 231, 224), (210, 206, 198), (240, 238, 233)], ball=(218, 214, 206))
COLORFUL = dict(base=(240, 238, 232), rings=[(214, 40, 57), (244, 160, 20), (246, 204, 20), (43, 168, 74), (27, 108, 168)],
                top=(122, 60, 170), blocks=[(214, 40, 57), (27, 108, 168), (246, 204, 20)], ball=(43, 168, 74))

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    scene(BEIGE).save(OUT / "beige.jpg", quality=88)
    scene(COLORFUL).save(OUT / "colorful.jpg", quality=88)
    print(f"wrote {OUT}/beige.jpg, colorful.jpg")
