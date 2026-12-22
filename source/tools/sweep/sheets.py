import sys,glob,os
from PIL import Image
tag=sys.argv[1];names=sys.argv[2].split(',') if len(sys.argv)>2 else None
fs=sorted(glob.glob(f'/tmp/sw/{tag}-*.png'),key=os.path.getmtime)
if names: fs=[f'/tmp/sw/{tag}-{n}.png' for n in names]
W=330;Hh=int(W*2532/1170);N=6
for i in range(0,len(fs),N):
  im=Image.new('RGB',(W*N+5*(N-1),Hh+18),(255,0,255))
  from PIL import ImageDraw
  d=ImageDraw.Draw(im)
  for j,f in enumerate(fs[i:i+N]):
    a=Image.open(f).convert('RGB').resize((W,Hh),Image.LANCZOS);im.paste(a,(j*(W+5),18));d.text((j*(W+5)+4,3),os.path.basename(f)[len(tag)+1:-4],fill=(0,0,0))
  im.save(f'/tmp/cs-{tag}-{i//N:02d}.png')
print(len(fs))
