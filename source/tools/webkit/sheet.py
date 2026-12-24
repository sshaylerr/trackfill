# contact sheet of run.sh's pictures: python3 sheet.py /tmp/wk/out/<name>-<prefix> names.txt out.png <from> <to> <across>
import sys
from PIL import Image, ImageDraw
pre, names, out, a, b, cols = sys.argv[1], open(sys.argv[2]).read().split('\n'), sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6]); W = 300; ims = []
for i in range(a, b):
    try: im = Image.open(f'{pre}-{i}.png').convert('RGB')
    except Exception: continue
    im = im.resize((W, im.height * W // im.width), Image.LANCZOS); d = ImageDraw.Draw(im); d.rectangle((0, 0, 7 * len(names[i]) + 8, 14), fill=(255, 255, 0)); d.text((3, 1), names[i], fill=(0, 0, 0)); ims.append(im)
H = max(i.height for i in ims); S = Image.new('RGB', (cols * (W + 6), ((len(ims) + cols - 1) // cols) * (H + 6)), (255, 0, 255))
for k, im in enumerate(ims): S.paste(im, ((k % cols) * (W + 6), (k // cols) * (H + 6)))
S.save(out); print(S.size)
