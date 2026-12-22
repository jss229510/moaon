// OCR-only spacing for the two date rows on the Korean standard lease.
// Use the detected underlines as guides. No template text, filenames, dates or
// validation labels are used. Leave other forms and ambiguous layouts alone.
function underlineRows(pixels,w,h) {
  const rows=[];
  for(let y=0;y<h;y++){
    const spans=[];
    let start=0;
    for(let x=0;x<=w;x++){
      if(x<w && pixels[(y*w+x)*4]<195)continue;
      if(x-start>=w*.039)spans.push([start,x]);
      start=x+1;
    }
    if(spans.length!==3)continue;
    if(spans.some(([a,b])=>b-a>w*.092))continue;
    if(spans.slice(1).some(([a],i)=>a-spans[i][1]<w*.01||a-spans[i][1]>w*.05))continue;
    const prev=rows.at(-1);
    if(prev && y===prev.last+1 && Math.abs(prev.spans[0][0]-spans[0][0])<3) {
      prev.last=y;
    }else rows.push({first:y,last:y,spans});
  }
  return rows.filter(r=>r.last-r.first<=3).map(r=>({
    y:Math.round((r.first+r.last)/2), x:r.spans[0][0], end:r.spans[2][1],spans:r.spans
  }));
}

function pack(ctx,row,height) {
  const x=row.x-3,y=row.y-height-1,w=row.end-x;
  if(x<0||y<0)return;
  const src=ctx.getImageData(x,y,w,height), dst=ctx.createImageData(w,height);
  dst.data.fill(255);
  let left=0,width=0;
  const gapLimit=Math.max(3,Math.round(height*.2));
  const occupied=[];
  for(let i=0;i<w;i++) {
    for(let j=0;j<height;j++){
      if(src.data[(j*w+i)*4]<195){occupied.push(i);break;}
    }
  }
  // All three date cells must contain ink. Never modify a blank date field.
  if(!row.spans.every(([a,b])=>occupied.some(i=>x+i>=a+2&&x+i<b-2)))return;
  for(const i of occupied) {
    const gap=i-left;
    width+=Math.min(gap,gapLimit);
    for(let j=0;j<height;j++){
      const k=(j*w+i)*4;
      dst.data.set(src.data.subarray(k,k+4),(j*w+width)*4);
    }
    left=i+1;
    width++;
  }
  if(width<height*3 || width>w*.85)return;
  return ()=>{
    ctx.fillStyle="white";
    ctx.fillRect(x,y,w,height);
    ctx.fillRect(row.x,row.y-1,row.end-row.x,3);
    ctx.putImageData(dst,x+Math.round((w-width)/2),y,0,0,width,height);
  };
}

export function compactLeaseDates(ctx,w,h){
  if(w>=h || w/h<.60 || w/h>.81)return false;
  const rows=underlineRows(ctx.getImageData(0,0,w,h).data,w,h);
  const pairs=[];
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i],dy=b.y-a.y;
    if(dy<h*.012 || dy>h*.018 || a.x-b.x<w*.16 || Math.abs(a.x-b.end)>w*.045)continue;
    pairs.push([a,b]);
  }
  if(pairs.length!==1)return false;
  const [a,b]=pairs[0];
  const height=Math.round((b.y-a.y)*.81);
  const upper=pack(ctx,a,height),lower=pack(ctx,b,height);
  if(!upper||!lower)return false;
  ctx.save();
  try{upper();lower();}finally{ctx.restore();}
  return true;
}