"""Draw the extension icons and the Chrome Web Store promo tile.

    python store/make_assets.py

Writes extension/icons/icon{16,32,48,128}.png and store/promo-440x280.png.
Needs Pillow (pip install pillow). The PNGs are committed, so only rerun this
to change the artwork. The icon is shapes only (no font), so it renders the
same everywhere; the promo tile uses Segoe UI from Windows.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
GREEN = (21, 128, 61)        # matches the "Sponsors regularly" card
GREEN_DARK = (14, 90, 43)
WHITE = (255, 255, 255)
SCALE = 8                    # draw big, then downsample for smooth edges


def icon(size: int, pad: float) -> Image.Image:
    """Green rounded square with a white check mark. pad = transparent margin, in px of the final size."""
    S = size * SCALE
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    p = pad * SCALE
    box = (p, p, S - p - 1, S - p - 1)
    side = S - 2 * p
    d.rounded_rectangle(box, radius=side * 0.22, fill=GREEN)
    # Check mark: a thick polyline with round joints.
    x0, y0 = p, p
    pts = [(x0 + side * 0.25, y0 + side * 0.53),
           (x0 + side * 0.43, y0 + side * 0.70),
           (x0 + side * 0.76, y0 + side * 0.34)]
    w = int(side * (0.15 if size <= 16 else 0.13))
    d.line(pts, fill=WHITE, width=w, joint="curve")
    for x, y in (pts[0], pts[-1]):
        d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def font(size: int, bold: bool = False):
    name = "segoeuib.ttf" if bold else "segoeui.ttf"
    try:
        return ImageFont.truetype(f"C:/Windows/Fonts/{name}", size)
    except OSError:
        return ImageFont.load_default(size)


def promo() -> Image.Image:
    W, H = 440, 280
    img = Image.new("RGB", (W, H), GREEN_DARK)
    d = ImageDraw.Draw(img)
    # soft diagonal band for depth
    d.polygon([(W * 0.55, 0), (W, 0), (W, H), (W * 0.30, H)], fill=GREEN)
    img.paste(icon(84, 0), (36, 44), icon(84, 0))
    d.text((36, 146), "H-1B Sponsor Check", font=font(32, bold=True), fill=WHITE)
    d.text((36, 192), "See a company's H-1B sponsorship history", font=font(17), fill=(220, 252, 231))
    d.text((36, 216), "right on job listings and career sites.", font=font(17), fill=(220, 252, 231))
    return img


def main():
    out = ROOT / "extension" / "icons"
    out.mkdir(exist_ok=True)
    # Chrome's guideline for 128: 96x96 artwork with 16 px transparent padding.
    for size, pad in ((16, 0), (32, 1), (48, 2), (128, 16)):
        icon(size, pad).save(out / f"icon{size}.png", optimize=True)
    promo().save(ROOT / "store" / "promo-440x280.png", optimize=True)
    print("wrote", ", ".join(f"icon{s}.png" for s in (16, 32, 48, 128)), "and promo-440x280.png")


if __name__ == "__main__":
    main()
