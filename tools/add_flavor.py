"""Adds a flavor made from your own pictures.
usage: python tools/add_flavor.py <id> "<Label>" <card-back image> <background image> [base flavor, default awesome]

Writes, normal and high-res:
  www/img/cards-<id>.png  the base flavor's card sheet with your picture inside the card back's border
  www/img/<id>-off.png / <id>-on.png  the Settings button (Lo-Fi's frame with your card back and label)
  www/img/bg-<id>.jpg  the game background (shown filling the screen)
For high-res mode, upscale the background into www/img/hd/ (see README: tools/upscale.py with x4plus.pth;
for a soft photo, a light blur first and plain model output give cleaner gradients).
Then add <id> to FLAVORS in www/game.js and a button to Settings in www/index.html, and run tools/hdlist (see README).
"""
import sys, pathlib
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'www'
fid, label, back_path, bg_path = sys.argv[1:5]
base = sys.argv[5] if len(sys.argv) > 5 else 'awesome'
back = ImageOps.exif_transpose(Image.open(back_path)).convert('RGB')
bg = ImageOps.exif_transpose(Image.open(bg_path)).convert('RGB')

def fit(im, w, h):
    """cover-crop to w x h"""
    return ImageOps.fit(im, (round(w), round(h)), Image.LANCZOS)

def rounded_mask(w, h, r, scale=4):
    m = Image.new('L', (w * scale, h * scale), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w * scale - 1, h * scale - 1), r * scale, fill=255)
    return m.resize((w, h), Image.LANCZOS)

# card sheets: the back is 88x128 at (801,0) in 1024-sheet units; its border is ~5.2 units on every side
for sub, size in [('', 1024), ('hd/', 2560)]:
    sheet = Image.open(ROOT / 'img' / sub / f'cards-{base}.png').convert('RGBA')
    k = sheet.width / 1024
    x, y, w, h = round((801 + 5.2) * k), round(5.2 * k), round(78 * k), round(117.6 * k)
    art = fit(back, w, h).convert('RGBA')
    sheet.paste(art, (x, y), rounded_mask(w, h, max(1, round(1.2 * k))))
    sheet.save(ROOT / 'img' / sub / f'cards-{fid}.png', optimize=True)

# Settings buttons from Lo-Fi's (plain frame, no sparkles): new card art inside the card, new label
font_path = str(ROOT / 'fonts' / 'pfhandbookpro-medium.ttf')
for sub, k in [('hd/', 1.0), ('', 197 / 443)]:
    for state in ['off', 'on']:
        im = Image.open(ROOT / 'img' / 'hd' / f'lofi-{state}.png').convert('RGBA')   # work at high-res, scale down for normal
        # inside of the card: x 158..288, y 121..316 at high-res
        art = fit(back, 131, 196).convert('RGBA')
        im.paste(art, (158, 121))
        # label: clear Lo-Fi's and draw ours in the same font, size and color
        d = ImageDraw.Draw(im)
        d.rectangle((0, 402, im.width, im.height), fill=(0, 0, 0, 0))
        color = (250, 250, 220, 255) if state == 'off' else (231, 228, 207, 255)
        size = 62
        f = ImageFont.truetype(font_path, size)
        while d.textlength(label, font=f) > im.width - 20 and size > 30:
            size -= 2; f = ImageFont.truetype(font_path, size)
        d.text((im.width / 2, 451), label, font=f, fill=color, anchor='ms')
        if k != 1.0: im = im.resize((197, 210), Image.LANCZOS)
        im.save(ROOT / 'img' / sub / f'{fid}-{state}.png', optimize=True)

# game background: keep the picture's own shape (it's drawn to cover the screen); cap the size
w, h = bg.size
s = min(1.0, 1440 / max(w, h))
bg.resize((round(w * s), round(h * s)), Image.LANCZOS).save(ROOT / 'img' / f'bg-{fid}.jpg', quality=90)
print('made flavor', fid)
