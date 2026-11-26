import os, sys, struct, zlib, plistlib
from PIL import Image
import texture2ddecoder

src, dst = sys.argv[1], sys.argv[2]
os.makedirs(dst, exist_ok=True)

def uncrush(path):
    data = open(path, 'rb').read()
    if b'CgBI' not in data[:40]:
        return Image.open(path).convert('RGBA')
    pos = 8; idat = b''; w = h = 0
    while pos < len(data):
        ln, = struct.unpack('>I', data[pos:pos+4]); typ = data[pos+4:pos+8]
        body = data[pos+8:pos+8+ln]; pos += 12 + ln
        if typ == b'IHDR': w, h = struct.unpack('>II', body[:8])
        elif typ == b'IDAT': idat += body
        elif typ == b'IEND': break
    raw = zlib.decompress(idat, -15)
    stride = w * 4
    out = bytearray(); prev = bytearray(stride); i = 0
    for y in range(h):
        f = raw[i]; i += 1
        line = bytearray(raw[i:i+stride]); i += stride
        for x in range(stride):
            a = line[x-4] if x >= 4 else 0
            b = prev[x]; c = prev[x-4] if x >= 4 else 0
            if f == 1: line[x] = (line[x] + a) & 255
            elif f == 2: line[x] = (line[x] + b) & 255
            elif f == 3: line[x] = (line[x] + ((a + b) >> 1)) & 255
            elif f == 4:
                p = a + b - c; pa, pb, pc = abs(p-a), abs(p-b), abs(p-c)
                pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                line[x] = (line[x] + pr) & 255
        out += line; prev = line
    img = Image.frombytes('RGBA', (w, h), bytes(out))
    b_, g_, r_, a_ = img.split()
    img = Image.merge('RGBA', (r_, g_, b_, a_))
    # un-premultiply alpha
    px = img.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if 0 < a < 255:
                px[x, y] = (min(255, r*255//a), min(255, g*255//a), min(255, b*255//a), a)
    return img

def pvr(path):
    d = open(path, 'rb').read()
    hdr = struct.unpack('<13I', d[:52])
    h, w, flags, size = hdr[1], hdr[2], hdr[4], hdr[5]
    fmt = flags & 0xff
    body = d[52:52+size]
    if fmt == 0x19: rgba = texture2ddecoder.decode_pvrtc(body, w, h, False)
    elif fmt == 0x18: rgba = texture2ddecoder.decode_pvrtc(body, w, h, True)
    else: raise ValueError(f'fmt {fmt:#x}')
    img = Image.frombytes('RGBA', (w, h), rgba, 'raw', 'BGRA')
    if flags & 0x10000: img = img.transpose(Image.FLIP_TOP_BOTTOM)
    return img

for f in sorted(os.listdir(src)):
    p = os.path.join(src, f); base, ext = os.path.splitext(f)
    try:
        if ext == '.png': uncrush(p).save(os.path.join(dst, f))
        elif ext == '.pvr': pvr(p).save(os.path.join(dst, base + '.png'))
        elif ext in ('.plist', '.ttf', '.txt'):
            open(os.path.join(dst, f), 'wb').write(open(p, 'rb').read())
            if ext == '.plist':
                try:
                    pl = plistlib.load(open(p, 'rb'))
                    import json; json.dump(pl, open(os.path.join(dst, base + '.json'), 'w'), indent=1)
                except Exception: pass
    except Exception as e:
        print('FAIL', f, e)
print('done')
