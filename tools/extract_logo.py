"""Extrahiert Logo (mit Transparenz) und Globus-Symbol aus einem Muster-Angebot (PDF).
Aufruf:  python3 tools/extract_logo.py muster.pdf
Benötigt: poppler-utils (pdfimages, pdftoppm), Pillow, numpy, scipy
"""
import subprocess, sys, tempfile, os
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as ndi

pdf = sys.argv[1]
out = os.path.join(os.path.dirname(__file__), '..', 'assets')
os.makedirs(out, exist_ok=True)
tmp = tempfile.mkdtemp()
subprocess.run(['pdfimages', '-png', pdf, os.path.join(tmp, 'img')], check=True)
rgb = Image.open(os.path.join(tmp, 'img-000.png')).convert('RGB')
alpha = Image.open(os.path.join(tmp, 'img-001.png')).convert('L')

S = 4
a = np.asarray(alpha).astype(float) / 255
c = np.asarray(rgb).astype(float)
core = a > 0.9
idx = ndi.distance_transform_edt(~core, return_distances=False, return_indices=True)
bled = Image.fromarray(c[idx[0], idx[1]].astype('uint8'))
big = bled.resize((rgb.width * S, rgb.height * S), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=3))
ab = alpha.resize((rgb.width * S, rgb.height * S), Image.BICUBIC).filter(ImageFilter.GaussianBlur(0.8))
x = np.clip((np.asarray(ab).astype(float) / 255 - 0.42) * 3.2 + 0.5, 0, 1)
res = big.convert('RGBA'); res.putalpha(Image.fromarray((x * 255).astype('uint8')))
res.save(os.path.join(out, 'logo.png'))

# Globus neben der Webadresse (Position im Muster, bei 400 dpi)
subprocess.run(['pdftoppm', '-png', '-r', '400', '-f', '1', '-l', '1', pdf, os.path.join(tmp, 'big')], check=True)
big_page = Image.open([os.path.join(tmp, f) for f in os.listdir(tmp) if f.startswith('big')][0]).convert('RGB')
s = 400 / 150
big_page.crop((int(494 * s), int(266 * s), int(520 * s), int(294 * s))).save(os.path.join(out, 'globe.png'))
print('Logo und Globus gespeichert in', os.path.abspath(out))
