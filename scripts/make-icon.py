#   Copyright (C) 2026 myryafka     .
# .  Please preserve the attribution   .
# .      github.com/anissimov12       */

"""scripts/make-icon.py - builds icon.ico (every Windows icon size) from icon.png

    python scripts/make-icon.py icon.png icon.ico [--preview <folder>]        (needs Pillow: pip install pillow)

Why not just resize icon.png: it is 96x96, and Windows asks for 16, 20, 24, 32, 40, 48, 64, 72, 96, 128
and 256 px (100-250% scaling, Explorer views, the taskbar, the tray). One resized picture is soft at
small sizes and a smear at 256. So the artwork is REBUILT from the small PNG at 12x resolution and each
size is drawn from that master on its own:
  * the rounded square: its edges are read from the alpha channel with sub-pixel accuracy, the corner
    radius is fitted against the PNG;
  * the background (the dark gradient and the glow at the bottom) is separated from the rays by
    normalised convolution and scaled up smoothly;
  * the rays: their coverage is scaled up and cut again at 50% - the edges become crisp at any size
    (the PNG's anti-aliased edge pixels carry the shape to a fraction of a pixel);
  * the soft shadow around the rays is refitted so the master looks like the PNG when scaled back.
Per size: its own margin (a 16 px icon cannot spare 8% on each side) and, below 48 px, slightly bolder
rays so they stay readable. Sizes up to 96 px are stored as 32-bit DIB entries (what every Windows
tool reads), 128 and 256 px as PNG (small, and clear of a Bun limit - see PNG_FROM).
Nothing here is needed to build ccfg: icon.ico is committed; run this only when icon.png changes."""

import argparse
import io
import struct
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter

SIZES = [16, 20, 24, 32, 40, 48, 64, 72, 96, 128, 256]
# transparent border per side, in pixels of the final size
MARGIN = {16: 1, 20: 1, 24: 1, 32: 2, 40: 2, 48: 2, 64: 3, 72: 4, 96: 5, 128: 6, 256: 12}
# rays are cut a little below 50% coverage on small sizes: bolder, so they do not wash out
BIAS = {16: 0.16, 20: 0.13, 24: 0.10, 32: 0.06, 40: 0.04, 48: 0.02}
K = 12  # master = the PNG x12
# From this size up the image is stored as PNG, below it as a 32-bit DIB. A DIB of 128 px is 67 KB, and
# `bun build --windows-icon` writes the byte count of an icon into its group table as 16 bits (67624 ->
# 2088): the table then disagrees with the image. PNG entries (valid since Windows Vista) stay far below.
PNG_FROM = 128
SMOOTH = 0.95  # contour smoothing of the rays, in PNG pixels


def smoothstep_lut(center: float, width: float):
    lut = []
    for i in range(256):
        t = min(1.0, max(0.0, (i / 255 - (center - width)) / (2 * width)))
        lut.append(round(255 * t * t * (3 - 2 * t)))
    return lut


def square_edges(alpha: Image.Image):
    """left, top, right, bottom of the rounded square in PNG pixel units (a pixel i covers i..i+1)"""
    w, h = alpha.size
    px = alpha.load()
    row = [px[x, h // 2] / 255 for x in range(w)]
    col = [px[w // 2, y] / 255 for y in range(h)]
    left = sum(1 - a for a in row[: w // 2])
    right = w - sum(1 - a for a in row[w // 2 :])
    top = sum(1 - a for a in col[: h // 2])
    bottom = h - sum(1 - a for a in col[h // 2 :])
    return left, top, right, bottom


def square_mask(size, box, radius, scale):
    """the rounded square, anti-aliased by 2x supersampling; `box`/`radius` in PNG units, `scale` = px per unit"""
    ss = 2
    big = Image.new("L", (size[0] * ss, size[1] * ss), 0)
    l, t, r, b = (v * scale * ss for v in box)
    ImageDraw.Draw(big).rounded_rectangle([l, t, r - 1, b - 1], radius=radius * scale * ss, fill=255)
    return big.resize(size, Image.BOX)


def fit_radius(alpha: Image.Image, box):
    best = (1e18, 10.0)
    px = alpha.load()
    w, h = alpha.size
    r = 6.0
    while r <= 24.0:
        m = square_mask((w, h), box, r, 1).load()
        err = sum(abs(m[x, y] - px[x, y]) for y in range(h) for x in range(w))
        if err < best[0]:
            best = (err, r)
        r += 0.25
    return best[1]


def separable_gauss(vals, w, h, sigma):
    rad = int(sigma * 3)
    k = [pow(2.718281828, -(i * i) / (2 * sigma * sigma)) for i in range(-rad, rad + 1)]
    tmp = [0.0] * (w * h)
    for y in range(h):
        for x in range(w):
            s = 0.0
            for i, kv in enumerate(k):
                xx = x + i - rad
                if 0 <= xx < w:
                    s += kv * vals[y * w + xx]
            tmp[y * w + x] = s
    out = [0.0] * (w * h)
    for y in range(h):
        for x in range(w):
            s = 0.0
            for i, kv in enumerate(k):
                yy = y + i - rad
                if 0 <= yy < h:
                    s += kv * tmp[yy * w + x]
            out[y * w + x] = s
    return out


def separate(png: Image.Image):
    """-> (background estimate under the whole picture, ray coverage 0..1), both as PNG-sized lists"""
    w, h = png.size
    lum = list(png.getchannel("R").tobytes())
    alpha = list(png.getchannel("A").tobytes())
    # "ray-ish" = bright, then widened by 3 px: those pixels carry no information about the background
    rayish = [1 if (alpha[i] >= 250 and lum[i] >= 160) else 0 for i in range(w * h)]
    grown = rayish[:]
    for y in range(h):
        for x in range(w):
            if rayish[y * w + x]:
                for dy in range(-3, 4):
                    for dx in range(-3, 4):
                        xx, yy = x + dx, y + dy
                        if 0 <= xx < w and 0 <= yy < h:
                            grown[yy * w + xx] = 1
    known = [1.0 if (alpha[i] >= 250 and not grown[i]) else 0.0 for i in range(w * h)]
    num = separable_gauss([known[i] * lum[i] for i in range(w * h)], w, h, 3.5)
    den = separable_gauss(known, w, h, 3.5)
    mean = sum(lum[i] for i in range(w * h) if known[i]) / max(1, sum(known))
    bg = [num[i] / den[i] if den[i] > 1e-4 else mean for i in range(w * h)]
    cov = []
    for i in range(w * h):
        if alpha[i] < 250:
            cov.append(0.0)
        else:
            cov.append(min(1.0, max(0.0, (lum[i] - bg[i]) / max(1.0, 255 - bg[i]))))
    return bg, cov


class Master:
    """the artwork at K x the PNG, in pieces so a size can pick its own ray weight"""

    def __init__(self, png: Image.Image):
        w, h = png.size
        self.png = png
        self.size = (w * K, h * K)
        self.box = square_edges(png.getchannel("A"))
        self.radius = fit_radius(png.getchannel("A"), self.box)
        bg, cov = separate(png)
        f = Image.new("F", (w, h))
        f.putdata(bg)
        self.bg = f.resize(self.size, Image.BICUBIC).convert("L")
        c = Image.new("L", (w, h))
        c.putdata([round(255 * v) for v in cov])
        self.cov = c.resize(self.size, Image.BICUBIC)
        self.smooth = self.cov.filter(ImageFilter.GaussianBlur(SMOOTH * K))
        self.alpha = square_mask(self.size, self.box, self.radius, K)
        self.shadow_strength, self.shadow_sigma = self._fit_shadow()

    def rays(self, bias: float):
        # the PNG is 96 px and 8-bit: its edges carry the shape but also a little ripple. A blur of a
        # fraction of a source pixel before the cut irons the contour flat (a straight edge stays where it
        # is: the 50% line of a blurred step does not move)
        return self.smooth.point(smoothstep_lut(0.5 - bias, 0.05))

    def compose(self, bias=0.0, strength=None, sigma=None):
        strength = self.shadow_strength if strength is None else strength
        sigma = self.shadow_sigma if sigma is None else sigma
        rays = self.rays(bias)
        gray = self.bg
        if strength > 0:
            soft = self.rays(0.0).filter(ImageFilter.GaussianBlur(sigma * K))
            shade = soft.point([round(255 - strength * v) for v in range(256)])
            gray = ImageChops.multiply(gray, shade)
        gray = Image.composite(Image.new("L", self.size, 255), gray, rays)
        out = gray.convert("RGB")
        out.putalpha(self.alpha)
        return out

    def _fit_shadow(self):
        """the PNG has a soft dark halo around the rays: pick the strength/blur that makes the master,
        scaled back to the PNG's size, closest to the PNG itself"""
        w, h = self.png.size
        src = self.png.getchannel("R").load()
        al = self.png.getchannel("A").load()
        best = (1e18, 0.0, 1.5)
        for sigma in (1.0, 1.6, 2.4):
            for strength in (0.0, 0.1, 0.2, 0.3, 0.4):
                m = self.compose(0.0, strength, sigma).convert("RGB").resize((w, h), Image.LANCZOS).getchannel("R").load()
                err = sum(abs(m[x, y] - src[x, y]) for y in range(h) for x in range(w) if al[x, y] >= 250)
                if err < best[0]:
                    best = (err, strength, sigma)
        return best[1], best[2]

    def render(self, n: int) -> Image.Image:
        l, t, r, b = self.box
        margin = MARGIN[n]
        scale = (n - 2 * margin) / ((r - l) * K)  # target px per master px
        pad = margin / scale
        view = (l * K - pad, t * K - pad, r * K + pad, b * K + pad)
        return self.compose(BIAS.get(n, 0.0)).resize((n, n), Image.LANCZOS, box=view)


def dib(img: Image.Image) -> bytes:
    """a 32-bit icon image the way .ico stores it: BITMAPINFOHEADER (height doubled), BGRA rows bottom-up, AND mask"""
    w, h = img.size
    px = img.load()
    pixels = bytearray()
    for y in range(h - 1, -1, -1):
        for x in range(w):
            r, g, b, a = px[x, y]
            pixels += bytes((b, g, r, a) if a else (0, 0, 0, 0))
    mask = bytes(((w + 31) // 32 * 4) * h)  # all zero: the alpha channel carries the transparency
    return struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, len(pixels) + len(mask), 0, 0, 0, 0) + bytes(pixels) + mask


def write_ico(images: dict, path: str):
    payloads = []
    for n in sorted(images):
        if n >= PNG_FROM:
            buf = io.BytesIO()
            images[n].save(buf, "PNG", optimize=True)
            payloads.append((n, buf.getvalue()))
        else:
            payloads.append((n, dib(images[n])))
    head = struct.pack("<HHH", 0, 1, len(payloads))
    offset = 6 + 16 * len(payloads)
    entries = b""
    for n, data in payloads:
        entries += struct.pack("<BBBBHHII", n % 256, n % 256, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    with open(path, "wb") as f:
        f.write(head + entries + b"".join(d for _, d in payloads))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("png")
    ap.add_argument("ico")
    ap.add_argument("--preview", help="folder for a contact sheet of every size (not part of the build)")
    a = ap.parse_args()

    png = Image.open(a.png).convert("RGBA")
    if png.size[0] != png.size[1]:
        sys.exit("icon.png must be square")
    m = Master(png)
    l, t, r, b = m.box
    print(f"square {l:.2f},{t:.2f} - {r:.2f},{b:.2f}  radius {m.radius}  ray shadow strength {m.shadow_strength} sigma {m.shadow_sigma}")
    images = {n: m.render(n) for n in SIZES}
    write_ico(images, a.ico)
    print("wrote", a.ico, "sizes", ", ".join(str(n) for n in SIZES))

    if a.preview:
        # one row at 1:1, one at 4x nearest (the pixels as they are), on light and dark
        for name, bgc in (("light", (243, 243, 243)), ("dark", (32, 32, 32))):
            sheet = Image.new("RGB", (sum(n * 3 + 12 for n in SIZES[:6]) + 12, 12 + 16 * 3 + 12 + 48 * 4 + 24), bgc)
            x = 12
            for n in SIZES[:6]:
                big = images[n].resize((n * 3, n * 3), Image.NEAREST)
                sheet.paste(big, (x, 12), big)
                x += n * 3 + 12
            sheet.save(f"{a.preview}/sizes-{name}.png")
        for n in (128, 256):
            im = Image.new("RGB", (n, n), (243, 243, 243))
            im.paste(images[n], (0, 0), images[n])
            im.save(f"{a.preview}/size-{n}.png")
        m.compose().resize((96, 96), Image.LANCZOS).save(f"{a.preview}/rebuilt-96.png")


if __name__ == "__main__":
    main()
