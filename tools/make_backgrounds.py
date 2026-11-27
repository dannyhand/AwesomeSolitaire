"""Rebuild the high-res Lo-Fi and Mundane game backgrounds (www/img/hd/) from the originals (www/img/).

Mundane: the original is a saffiano-style leather: two sets of fine grooves ~6.1 texels apart at ~39 and
~126 degrees. AI upscaling fattens the grooves, so the pattern is redrawn procedurally at full resolution
and lit/coloured with the original's low-frequency light (vignette, colour, variation).

Lo-Fi: a soft blue light-leak photo whose visible bottom-left corner is near-black (it read as navy on the
iPod's dimmer screen). Enlarged smoothly, shadows lifted toward navy, then fresh film grain added at full
resolution so it stays crisp.

usage: python tools/make_backgrounds.py www/img www/img/hd [scale=3]
"""
import sys
import numpy as np
from PIL import Image, ImageFilter

src, dst = sys.argv[1], sys.argv[2]
S = int(sys.argv[3]) if len(sys.argv) > 3 else 3
rng = np.random.default_rng(7)


def smooth_noise(h, w, scale, rng):
    """band-limited noise in [-1, 1] with features about `scale` px across"""
    sh, sw = max(2, h // scale + 2), max(2, w // scale + 2)
    n = Image.fromarray(((rng.random((sh, sw)) * 255)).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    a = np.asarray(n, np.float32) / 127.5 - 1
    return a / (np.abs(a).max() + 1e-6)


def lowpass(img, radius):
    return np.asarray(img.filter(ImageFilter.GaussianBlur(radius)), np.float32)


# ---------------------------------------------------------------- Mundane
def mundane():
    orig = Image.open(f'{src}/bg-mundane.jpg').convert('RGB')
    W, H = orig.size[0] * S, orig.size[1] * S
    base = lowpass(orig.resize((W, H), Image.BICUBIC), 7 * S)            # the original's light, no texture
    o = np.asarray(orig, np.float32)
    detail_ratio = (o.mean(2) - lowpass(orig, 7).mean(2)).std() / o.mean()  # how strong the texture is

    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    # organic wobble so the grooves aren't ruler-straight
    wx = smooth_noise(H, W, 60 * S, rng) * 2.6 * S + smooth_noise(H, W, 9 * S, rng) * 1.1 * S
    wy = smooth_noise(H, W, 60 * S, rng) * 2.6 * S + smooth_noise(H, W, 9 * S, rng) * 1.1 * S
    xx, yy = x + wx, y + wy
    P = 6.1 * S
    groove = []
    cells = []
    for ang in (39.5, 126.0):
        t = np.radians(ang)
        u = (xx * np.cos(t) + yy * np.sin(t)) / P
        d = np.abs(u - np.round(u))                                     # 0 on a groove, .5 mid-cell
        width = .07 + .025 * smooth_noise(H, W, 30 * S, rng)            # thin, slightly uneven grooves
        groove.append(np.exp(-(d / width) ** 2))
        cells.append(np.floor(u).astype(np.int64))
    g = np.maximum(groove[0], groove[1])
    # each cell is a rounded pebble: bright in the middle, lit from the top-left, with its own tone
    t1, t2 = np.radians(39.5), np.radians(126.0)
    f1 = ((xx * np.cos(t1) + yy * np.sin(t1)) / P) % 1
    f2 = ((xx * np.cos(t2) + yy * np.sin(t2)) / P) % 1
    bump = np.sin(np.pi * f1) * np.sin(np.pi * f2)                     # 0 at the grooves, 1 mid-pebble
    light = (np.cos(np.pi * f1) * .5 + np.cos(np.pi * f2) * .5)          # + toward the lit side of the pebble
    h = (cells[0] * 73856093 ^ cells[1] * 19349663) & 0xFFFF
    cell_tone = (h / 65535.0 - .5) * .5
    pattern = bump ** .7 * (1 + cell_tone) + light * .35 - g * .35
    grain = rng.normal(0, .12, (H, W)).astype(np.float32)
    pattern = pattern + Image_blur(grain, .6 * S)
    pattern = (pattern - pattern.mean()) / pattern.std()
    out = base * (1 + pattern[..., None] * detail_ratio * .8)
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(f'{dst}/bg-mundane.jpg', quality=90)
    print('mundane', W, H, 'detail ratio', round(float(detail_ratio), 3))


def Image_blur(a, r):
    lo, hi = a.min(), a.max()
    im = Image.fromarray(((a - lo) / (hi - lo) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))
    return np.asarray(im, np.float32) / 255 * (hi - lo) + lo


# ---------------------------------------------------------------- Lo-Fi
def lofi():
    orig = Image.open(f'{src}/bg-lofi.jpg').convert('RGB')
    W, H = orig.size[0] * S, orig.size[1] * S
    # strip the original's (blocky, low-res) grain, enlarge smoothly
    clean = orig.filter(ImageFilter.GaussianBlur(1.6)).resize((W, H), Image.LANCZOS)
    a = np.asarray(clean, np.float32)
    L = a.mean(2, keepdims=True) / 255
    navy = np.array([14, 28, 70], np.float32)
    lift = (1 - L) ** 2.6 * .7                                          # only the deep shadows move
    a = a * (1 - lift) + navy * lift
    a = a * 1.04 + 4                                                     # a touch brighter overall
    # fine film grain at full resolution (slightly coloured, luminance-weighted)
    gL = Image_blur(rng.normal(0, 1, (H, W)).astype(np.float32), .55 * S / 3)
    gC = np.stack([Image_blur(rng.normal(0, 1, (H, W)).astype(np.float32), .8 * S / 3) for _ in range(3)], -1)
    a = a + gL[..., None] * 7.5 + gC * 2.2
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(f'{dst}/bg-lofi.jpg', quality=90)
    print('lofi', W, H)


mundane()
lofi()
