// Fit each page edge to a sustained dark-to-light transition in the outer margin.
// Reject cropped, ambiguous or strongly foreshortened pages before changing pixels.
function edge(pixels, origin, along, across, length, depth) {
  const points=[];
  for(let t=Math.floor(length*.2);t<length*.8;t+=8) {
    const base=origin+t*along;
    for(let j=4;j<depth*.2;j++){
      const i=base+j*across;
      if(pixels[i]<178 || pixels[i]-pixels[i-3*across]<32 || pixels[i+4*across]<178)continue;
      points.push([t,j]); break;
    }
  }
  let best=[];
  const stride=Math.max(1,Math.floor(points.length/16));
  for(let i=0;i<points.length;i+=stride)for(let k=i+1;k<points.length;k+=stride){
    const [x,y]=points[i], [u,v]=points[k];
    if(u-x<length*.22)continue;
    const m=(v-y)/(u-x);
    if(Math.abs(m)>.15)continue;
    const hits=points.filter(([a,b])=>Math.abs(b-y-m*(a-x))<2.5);
    if(hits.length>best.length)best=hits;
  }
  if(best.length<length*.6/8*.72)return null;
  let x=0,y=0,xx=0,xy=0;
  for(const [t,d] of best){x+=t;y+=d;xx+=t*t;xy+=t*d;}
  const m=(xy*best.length-x*y)/(xx*best.length-x*x);
  return [m,(y-m*x)/best.length];
}

export function flattenPhoto(ctx,w,h) {
  const src=ctx.getImageData(0,0,w,h).data;
  const top=edge(src,1,4,w*4,w,h),bottom=edge(src,1+(h-1)*w*4,4,-w*4,w,h);
  if(!top||!bottom)return false;
  const left=edge(src,1,w*4,4,h,w),right=edge(src,1+(w-1)*4,w*4,-4,h,w);
  if(!left||!right)return false;
  function corner([m,b],[n,c]) {
    const x=(n*b+c)/(1-m*n);
    return [x,m*x+b];
  }
  const low=[-bottom[0],h-1-bottom[1]], far=[-right[0],w-1-right[1]];
  const [ax,ay]=corner(top,left),[bx,by]=corner(top,far);
  const [cx,cy]=corner(low,far),[dx,dy]=corner(low,left);
  if([ax,bx,cx,dx].some(x=>x<1||x>w-2)||[ay,by,cy,dy].some(y=>y<1||y>h-2) ||
     Math.min(bx-ax,cx-dx)<w*.63 || Math.min(dy-ay,cy-by)<h*.63)return false;
  // Project a unit square back to the detected page. Interpolate the original luminance once.
  const ex=ax-bx+cx-dx,ey=ay-by+cy-dy;
  const det=(bx-cx)*(dy-cy)-(by-cy)*(dx-cx);
  const g=(ex*(dy-cy)-ey*(dx-cx))/det, k=((bx-cx)*ey-(by-cy)*ex)/det;
  if(!Number.isFinite(g+k)||Math.abs(g)+Math.abs(k)>.24)return false;
  const out=ctx.createImageData(w,h), dst=out.data;
  for(let y=0,i=0;y<h;y++){
    const v=.003+.994*y/h;
    for(let x=0;x<w;x++,i+=4){
      const u=.003+.994*x/w, z=1+g*u+k*v;
      const sx=(ax+((1+g)*bx-ax)*u+((1+k)*dx-ax)*v)/z;
      const sy=(ay+((1+g)*by-ay)*u+((1+k)*dy-ay)*v)/z;
      const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
      const p=(iy*w+ix)*4+1,q=p+w*4;
      const value=(1-fy)*(src[p]*(1-fx)+src[p+4]*fx)+fy*(src[q]*(1-fx)+src[q+4]*fx);
      dst[i]=dst[i+1]=dst[i+2]=1.25*value-25;
      dst[i+3]=255;
    }
  }
  ctx.putImageData(out,0,0);
  return true;
}

// Tesseract may skip text surrounded by an isolated rectangular stamp.
// Only remove its four rules if a clear gutter separates them from the ink.
export function openHeaderBoxes(ctx,w,h) {
  const limit=Math.floor(h*.16);
  const image=ctx.getImageData(0,0,w,limit), px=image.data;
  const ink=(x,y)=>px[4*(y*w+x)+1]<168;
  let changed=false;
  for(let y=2;y<limit-24;y++){
    let left=0;
    for(let x=0;x<w;x++){
      if(ink(x,y))continue;
      const a=left,b=x-1,len=x-a;
      left=x+1;
      if(len<80 || len>w*.32 || a<2 || b>=w-2)continue;
      for(let bottom=y+24;bottom<Math.min(limit-5,y+len*.55);bottom++){
        if(!ink(a+8,bottom)||!ink(b-8,bottom))continue;
        let good=true,content=false;
        for(let i=a+6;i<=b-6 && good;i++){
          if(!ink(i,bottom) || ink(i,y+6) || ink(i,bottom-6))good=false;
        }
        for(let j=y+6;j<=bottom-6 && good;j++){
          if(!(ink(a,j)||ink(a+1,j)) || !(ink(b,j)||ink(b-1,j)) ||
              ink(a+6,j)||ink(b-6,j))good=false;
          if(ink((a+b)>>1,j))content=true;
        }
        if(!good || !content)continue;
        for(let j=y-1;j<=bottom+4;j++)for(let i=a-1;i<=b+1;i++){
          if(j>y+5 && j<bottom-5 && i>a+5 && i<b-5)continue;
          const p=(j*w+i)*4;
          px.fill(255,p,p+3);
        }
        changed=true;break;
      }
    }
  }
  if(changed)ctx.putImageData(image,0,0);
  return changed;
}

// Large isolated lines on a clear background are easily discarded by AUTO.
// This decision is made on pixels before recognition, never on an OCR result.
export function sparseScale(ctx,w,h) {
  const px=ctx.getImageData(0,0,w,h).data;
  const heights=[];
  let top=-1,ink=0;
  for (let y=0;y<=h;y++) {
    let hits=0;
    if (y<h) for(let i=y*w*4+1;i<(y+1)*w*4;i+=12) {
      if(px[i]<170) hits++;
    }
    ink+=hits;
    if(hits>=3) {
      if(top<0) top=y;
    } else if(top>=0) {
      if(y-top>=8) heights.push(y-top);
      if(heights.length>10) return null;
      top=-1;
    }
  }
  if (heights.length<2 || ink*3>w*h*.09 || heights.reduce((a,b)=>a+b,0)>h*.48) return null;
  heights.sort((a,b)=>a-b);
  const median=heights[Math.floor(heights.length/2)];
  return median>=38 ? Math.max(.4,Math.min(1,28/median)) : null;
}
