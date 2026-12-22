import {createCanvas,GlobalFonts} from "@napi-rs/canvas";

// Verify a proposed price against the glyphs in the very same OCR row.
// No second Tesseract call, synthetic labels, or changes to the page.
function components(ctx,x,y,w,h){
  const px=ctx.getImageData(x,y,w,h).data;
  const parts=[];
  for(let i=0;i<w;i++){
    for(let j=0;j<h;j++){
      if(px[4*(j*w+i)]>=165)continue;
      let b=parts.at(-1);
      if(!b || b.right<i)parts.push(b={left:i,right:i,top:h,bottom:0});
      b.right=i+1;
      b.top=Math.min(b.top,j);
      b.bottom=Math.max(b.bottom,j+1);
    }
  }
  return parts.map(b=>({...b,w:b.right-b.left,h:b.bottom-b.top,
    sample:()=>sample(px,w,b)}));
}

// Normalize each glyph into a small grayscale grid, preserving antialiasing.
function sample(px,w,b){
  const a=[];
  for(let y=0;y<16;y++)for(let x=0;x<10;x++){
    const i=b.left+(x+.5)*(b.right-b.left)/10-.5;
    const j=b.top+(y+.5)*(b.bottom-b.top)/16-.5;
    const u=Math.floor(i),v=Math.floor(j);
    const at=(p,q)=>px[4*(q*w+p)]??255;
    const row=q=>at(u,q)*(1-i+u)+at(u+1,q)*(i-u);
    a.push((row(v)*(1-j+v)+row(v+1)*(j-v))/255);
  }
  return a;
}
let references;
function templates(){
  if(references)return references;
  const ctx=createCanvas(48,48).getContext("2d");
  references=[];
  for(const ch of "0123456789()"){
    for(const size of [18,20,22,24]){
      ctx.fillStyle="white";ctx.fillRect(0,0,48,48);
      ctx.fillStyle="#162849";ctx.font=size+'px "Malgun Gothic"';
      ctx.fillText(ch,6,34);
      const [g]=components(ctx,0,0,48,48);
      if(g)references.push({ch,ratio:g.w/g.h,grid:g.sample()});
    }
  }
  return references;
}
function matches(g,ch){
  const grid=g.sample();
  let same=Infinity,other=Infinity;
  for(const r of templates()){
    const error=grid.reduce((s,x,i)=>s+(x-r.grid[i])**2,0)/grid.length+
      .45*(g.w/g.h-r.ratio)**2;
    if(r.ch===ch)same=Math.min(same,error);
    else other=Math.min(other,error);
  }
  return same<.09 && same+.004<other;
}
export function confirmsPrice(ctx,box,amount){
  if(!GlobalFonts.has("Malgun Gothic") || !/^[1-9]\d{5,7}$/.test(amount))return false;
  const {x,y,w,h}=box;
  if(h<16||h>80||w<150||y<h)return false;
  const parts=components(ctx,x,y-h,w,h);
  const price="("+Number(amount).toLocaleString("en-US")+")";
  let found=0;
  for(let i=0;i+price.length<=parts.length;i++){
    const open=parts[i];
    if(open.h<12||open.w>open.h*.45)continue;
    const ok=[...price].every((ch,j)=>{
      const g=parts[i+j];
      if(j && g.left-parts[i+j-1].right>open.h*.5)return false;
      if(ch===",")return g.h<open.h*.45 && g.top>open.top+open.h*.55;
      return g.h>=open.h*.68 && g.h<=open.h*1.2 &&
        Math.abs(g.top-open.top)<=open.h*.25 && matches(g,ch);
    });
    if(ok)found++;
  }
  return found===1;
}
