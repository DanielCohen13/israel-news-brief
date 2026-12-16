# Generates the app icon, maskable icon, Apple touch icon and iOS launch screens with Pillow.
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(__file__), '..', 'web')
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

def gradient(size, top=(37, 99, 235), bottom=(14, 42, 110)):
    w, h = size
    img = Image.new('RGB', size, top)
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        for x in range(w):
            px[x, y] = c
    return img

def glyph(draw, cx, cy, s):
    # A folded news page with headline lines and an accent dot.
    w, h = s * 0.56, s * 0.66
    x0, y0 = cx - w / 2, cy - h / 2
    r = s * 0.07
    draw.rounded_rectangle([x0, y0, x0 + w, y0 + h], radius=r, fill=(255, 255, 255))
    lx0, lx1 = x0 + w * 0.16, x0 + w * 0.84
    lw = max(2, int(s * 0.045))
    draw.rounded_rectangle([lx0, y0 + h * 0.16, lx1 - w * 0.2, y0 + h * 0.16 + lw * 1.6], radius=lw, fill=(30, 64, 175))
    for i, frac in enumerate([0.40, 0.55, 0.70, 0.85]):
        right = lx1 if i % 2 == 0 else lx1 - w * 0.18
        yy = y0 + h * frac - lw / 2
        draw.rounded_rectangle([lx0, yy, right, yy + lw], radius=lw / 2, fill=(148, 163, 184))
    d = s * 0.15
    draw.ellipse([x0 + w - d * 0.7, y0 - d * 0.3, x0 + w + d * 0.3, y0 + d * 0.7], fill=(249, 115, 22))

def icon(size, pad=0.0, rounded=False):
    img = gradient((size, size))
    if rounded:
        mask = Image.new('L', (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size, size], radius=int(size * 0.22), fill=255)
        bg = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        bg.paste(img, (0, 0), mask)
        img = bg
    d = ImageDraw.Draw(img)
    glyph(d, size / 2, size / 2, size * (1 - pad))
    return img

for s in (192, 512):
    icon(s).save(os.path.join(ROOT, 'icons', f'icon-{s}.png'))
    icon(s, pad=0.22).save(os.path.join(ROOT, 'icons', f'maskable-{s}.png'))
icon(180).save(os.path.join(ROOT, 'icons', 'apple-touch-icon.png'))
icon(64, rounded=True).save(os.path.join(ROOT, 'icons', 'favicon.png'))

# iOS launch screens (portrait), light background with the icon and the app name.
SPLASH = [(1179, 2556), (1290, 2796), (1170, 2532), (1125, 2436), (828, 1792), (750, 1334), (1242, 2688), (1284, 2778)]
font = ImageFont.truetype(FONT, 64)
for w, h in SPLASH:
    for mode, bg, fg in (('light', (248, 250, 252), (15, 23, 42)), ('dark', (11, 15, 25), (241, 245, 249))):
        img = Image.new('RGB', (w, h), bg)
        ic = icon(int(w * 0.28), rounded=True)
        img.paste(ic, ((w - ic.width) // 2, int(h * 0.38)), ic)
        d = ImageDraw.Draw(img)
        f = ImageFont.truetype(FONT, int(w * 0.06))
        text = 'Israel News Brief'
        tw = d.textlength(text, font=f)
        d.text(((w - tw) / 2, int(h * 0.38) + ic.height + w * 0.07), text, font=f, fill=fg)
        img.save(os.path.join(ROOT, 'splash', f'splash-{w}x{h}-{mode}.png'), optimize=True)
print('icons done')
