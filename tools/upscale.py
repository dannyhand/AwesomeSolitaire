"""Upscale images x4 with Real-ESRGAN (via spandrel), alpha-aware, tiled, then resize by --scale relative to the source.
usage: upscale.py MODEL SCALE OUTDIR files...
"""
import sys, os, time
import numpy as np, torch
from PIL import Image, ImageFilter
from spandrel import ModelLoader

torch.set_num_threads(os.cpu_count())
model_path, scale, outdir = sys.argv[1], float(sys.argv[2]), sys.argv[3]
files = sys.argv[4:]
os.makedirs(outdir, exist_ok=True)
model = ModelLoader().load_from_file(model_path).eval()
TILE, PAD = 192, 12

@torch.inference_mode()
def sr(arr):  # arr HxWx3 float 0..1 -> 4H x 4W x 3
    h, w, _ = arr.shape
    out = np.zeros((h * 4, w * 4, 3), np.float32)
    t = torch.from_numpy(arr).permute(2, 0, 1)[None]
    for y in range(0, h, TILE):
        for x in range(0, w, TILE):
            y0, x0 = max(0, y - PAD), max(0, x - PAD)
            y1, x1 = min(h, y + TILE + PAD), min(w, x + TILE + PAD)
            o = model(t[:, :, y0:y1, x0:x1])[0].permute(1, 2, 0).clamp(0, 1).numpy()
            ty, tx = (y - y0) * 4, (x - x0) * 4
            th, tw = min(TILE, h - y) * 4, min(TILE, w - x) * 4
            out[y * 4:y * 4 + th, x * 4:x * 4 + tw] = o[ty:ty + th, tx:tx + tw]
    return out

def bleed(img):
    """fill fully-transparent pixels with nearby opaque colours so edges don't get dark halos"""
    rgb = img.convert('RGB'); a = img.getchannel('A')
    mask = a.point(lambda v: 255 if v > 0 else 0)
    base = Image.new('RGB', img.size, (0, 0, 0)); base.paste(rgb, mask=mask)
    acc = base; m = mask
    for r in (2, 4, 8, 16, 32, 64):
        blur = acc.filter(ImageFilter.BoxBlur(r)); mb = m.filter(ImageFilter.BoxBlur(r))
        b = np.asarray(blur, np.float32); w = np.asarray(mb, np.float32)[..., None] / 255
        fill = np.where(w > 1e-3, b / np.maximum(w, 1e-3), 0).clip(0, 255).astype(np.uint8)
        cur = np.asarray(acc).copy(); mm = np.asarray(m) == 0
        cur[mm] = fill[mm]; acc = Image.fromarray(cur)
        m = Image.fromarray(np.maximum(np.asarray(m), (np.asarray(mb) > 0) * 255).astype(np.uint8))
    return acc

for f in files:
    t0 = time.time()
    img = Image.open(f); hasA = img.mode in ('RGBA', 'LA', 'P') and img.convert('RGBA').getextrema()[3][0] < 255
    img = img.convert('RGBA')
    W, H = img.size; tw, th = round(W * scale), round(H * scale)
    rgb = bleed(img) if hasA else img.convert('RGB')
    up = sr(np.asarray(rgb, np.float32) / 255)
    res = Image.fromarray((up * 255 + .5).astype(np.uint8)).resize((tw, th), Image.LANCZOS)
    # keep the original colours: low frequencies from a plain resize, detail from the AI upscale
    ref = rgb.resize((tw, th), Image.BICUBIC)
    rad = max(1.5, scale * 0.9)
    lo_ai = np.asarray(res.filter(ImageFilter.GaussianBlur(rad)), np.float32)
    lo_ref = np.asarray(ref.filter(ImageFilter.GaussianBlur(rad)), np.float32)
    mix = float(os.environ.get('DETAIL', '1'))
    out = lo_ref + (np.asarray(res, np.float32) - lo_ai) * mix + (np.asarray(ref, np.float32) - lo_ref) * (1 - mix)
    res = Image.fromarray(out.clip(0, 255).astype(np.uint8))
    if hasA:
        a = np.asarray(img.getchannel('A'), np.float32) / 255
        ua = sr(np.repeat(a[..., None], 3, 2)).mean(2)
        A = Image.fromarray((ua * 255 + .5).astype(np.uint8)).resize((tw, th), Image.LANCZOS)
        res = res.convert('RGBA'); res.putalpha(A)
    name = os.path.basename(f)
    if name.lower().endswith('.jpg'):
        res.convert('RGB').save(os.path.join(outdir, name), quality=92)
    else:
        res.save(os.path.join(outdir, name), optimize=True)
    print(f'{name} {W}x{H} -> {tw}x{th} {time.time() - t0:.1f}s', flush=True)
