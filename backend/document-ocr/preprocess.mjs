// Only for upright, light-background scans. Erase long thin table rules, not short strokes.
export function cleanRules(ctx,w,h) {
  const image=ctx.getImageData(0,0,w,h), px=image.data;
  const dark=new Uint8Array(w*h);
  let white=0;
  for(let i=0;i<dark.length;i++){
    const v=(px[i*4]+2*px[i*4+1]+px[i*4+2])/4;
    dark[i]=Number(v<188);
    if(v>231)white++;
  }
  if(white<0.7*w*h) return 0;
  const erase=new Uint8Array(w*h);
  let count=0;
  function scan(len,lines,step,stride){
    const threshold=Math.max(120,Math.floor(len*.16));
    for(let i=2;i<lines-2;i++){
      let start=0,last=-1;
      for(let j=0;j<=len;j++){
        if(j<len && dark[i*stride+j*step]){last=j;continue}
        if(j<len && j-last<3) continue;
        if(last-start>=threshold){
          count++;
          for(let k=start;k<=last;k++) {
            const t=i*stride+k*step;
            if(!dark[t-2*stride] || !dark[t+2*stride]) erase[t]=1;
          }
        }
        start=j+1;
      }
    }
  }
  scan(w,h,1,w);scan(h,w,w,1);
  if(count<3) return 0;
  for(let i=0;i<erase.length;i++) if(erase[i]) px.fill(255,i*4,i*4+3);
  ctx.putImageData(image,0,0);
  return count;
}