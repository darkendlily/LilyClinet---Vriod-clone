"""Build the Garden View Studio icon and logo from the lily artwork.

Usage: py -I scripts/make-brand.py <lily image> <repo root>
Writes  app-icon.png (1024², rounded tile, used by `tauri icon`)
        public/brand/lily.png (512², sidebar logo)
        public/favicon.png (64²)
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

src, root = Path(sys.argv[1]), Path(sys.argv[2])
img = Image.open(src).convert("RGB")
w, h = img.size

# Crop to the flower: find non-background pixels (the art sits on near-black)
px = img.load()
xs, ys = [], []
for y in range(h):
    for x in range(w):
        r, g, b = px[x, y]
        if r + g + b > 60:
            xs.append(x)
            ys.append(y)
x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
side = max(x1 - x0, y1 - y0) * 1.28  # breathing room around the flower
box = (int(cx - side / 2), int(cy - side / 2), int(cx + side / 2), int(cy + side / 2))
flower = img.crop(box)

def tile(size: int, radius_ratio: float) -> Image.Image:
    art = flower.resize((size, size), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * radius_ratio), fill=255)
    out.paste(art, (0, 0), mask)
    return out

tile(1024, 0.22).save(root / "app-icon.png")
(root / "public" / "brand").mkdir(parents=True, exist_ok=True)
tile(512, 0.22).save(root / "public" / "brand" / "lily.png")
tile(64, 0.22).save(root / "public" / "favicon.png")
print("flower box", box, "from", img.size)

# ---- Installer artwork (NSIS wizard + MSI dialogs), lily on the app's near-black ----
from PIL import ImageFont

INK = (16, 12, 16)        # app background
PINK = (238, 138, 171)    # --accent
LEAF = (79, 191, 110)     # --leaf
inst = root / "src-tauri" / "installer"
inst.mkdir(parents=True, exist_ok=True)

def font(size: int, bold: bool = False):
    for name in (("segoeuib.ttf" if bold else "segoeui.ttf"), "arial.ttf"):
        try:
            return ImageFont.truetype(f"C:/Windows/Fonts/{name}", size)
        except OSError:
            pass
    return ImageFont.load_default()

def logo(size: int) -> Image.Image:
    return tile(size, 0.22)

def centered(draw, text, y, fnt, fill, width, x0=0):
    tw = draw.textlength(text, font=fnt)
    draw.text((x0 + (width - tw) / 2, y), text, font=fnt, fill=fill)

# NSIS welcome/finish sidebar: 164x314
side = Image.new("RGB", (164, 314), INK)
lg = logo(120)
side.paste(lg, (22, 64), lg)
d = ImageDraw.Draw(side)
centered(d, "Garden View", 200, font(19, True), (245, 240, 244), 164)
centered(d, "Studio", 224, font(15), PINK, 164)
d.rectangle((52, 252, 112, 254), fill=LEAF)
side.save(inst / "nsis-sidebar.bmp")

# NSIS header (top-right of inner pages, white background): 150x57
head = Image.new("RGB", (150, 57), (255, 255, 255))
lg = logo(45)
head.paste(lg, (99, 6), lg)
head.save(inst / "nsis-header.bmp")

# MSI banner (top of inner dialogs, text drawn on the left in black): 493x58
banner = Image.new("RGB", (493, 58), (255, 255, 255))
lg = logo(46)
banner.paste(lg, (437, 6), lg)
banner.save(inst / "msi-banner.bmp")

# MSI welcome/finish dialog: 493x312, art on the left 164 px, text area right stays white
dlg = Image.new("RGB", (493, 312), (255, 255, 255))
panel = Image.new("RGB", (164, 312), INK)
lg = logo(120)
panel.paste(lg, (22, 62), lg)
d = ImageDraw.Draw(panel)
centered(d, "Garden View", 198, font(19, True), (245, 240, 244), 164)
centered(d, "Studio", 222, font(15), PINK, 164)
d.rectangle((52, 250, 112, 252), fill=LEAF)
dlg.paste(panel, (0, 0))
dlg.save(inst / "msi-dialog.bmp")
print("installer art ->", inst)
