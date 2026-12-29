let r=require,g=new(r('engine').MotaGame),[s,t]=JSON.parse(r('zlib').brotliDecompressSync(r('fs').readFileSync('t'))),a=t,k=2e3,b=g.flags
for(g.z=+s[process.argv[2]];g.z>=0&&k&&!b.won;){let[x,y,d,f,i,...c]=a
if(f?.pop)a=(y==+y?g.getBlockNum(g.x+y,g.y+x):x?g[y]%x:g[y])>d?i:f
else{r('frontier').navigateTo(g,f||g.floorId,x+!f*g.x,y+!f*g.y,{moveOnly:1})
i?g.useItem(i):g.step(d,c)
a=t;k--}}
if(b.TE*b.won*g.hp<1)throw 0
process.stdout.write(JSON.stringify(g.exportH5Route()))
