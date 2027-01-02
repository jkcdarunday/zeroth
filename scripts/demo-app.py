from PIL import Image, ImageDraw
# Side by side, with round corners and a thin edge, so that they stand out on dark and on light pages.
n=['list','ask','waiting']; W,H=780,1600; gap=70; e=6; o=Image.new('RGBA',(3*(W+2*e)+2*gap,H+2*e),(0,0,0,0))
for i,f in enumerate(n):
  x=i*(W+2*e+gap); ImageDraw.Draw(o).rounded_rectangle([x,0,x+W+2*e-1,H+2*e-1],76,fill=(90,90,94,255))
  m=Image.new('L',(W,H),0); ImageDraw.Draw(m).rounded_rectangle([0,0,W-1,H-1],70,fill=255); o.paste(Image.open(f'.artifacts/demo-app/{f}.png').convert('RGB'),(x+e,e),m)
o=o.resize((1400,round(o.height*1400/o.width)),Image.LANCZOS); o.save('docs/media/app.png',optimize=True)
