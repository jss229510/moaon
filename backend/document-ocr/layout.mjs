// Align side-by-side cells by vertical overlap. Use only for structured fields.
// Never replace original OCR lines or the separate masking layout.
export function tableRows(items){
  const ranked=items.filter(t=>t.h>0 && t.text.trim()).map(t=>({...t, mid:t.y-t.h/2}))
    .sort((a,b)=>a.mid-b.mid || a.x-b.x);
  const rows=[];
  for(const cell of ranked){
    const near=rows.slice(-4).reverse().find(row=>{
      const a=row.anchor;
      const overlap=Math.min(a.y,cell.y)-Math.max(a.y-a.h,cell.y-cell.h);
      const h=Math.min(a.h,cell.h);
      return overlap>0.55*h && Math.abs(a.mid-cell.mid)<=Math.min(16,0.65*h)
        && row.parts.every(b=>Math.min(b.x+b.w,cell.x+cell.w)-Math.max(cell.x,b.x)<0.25*Math.min(b.w,cell.w));
    });
    if(near) near.parts.push(cell);
    else rows.push({anchor:cell,parts:[cell]});
  }
  return rows.map(r=>r.parts.sort((a,b)=>a.x-b.x).map(c=>c.text).join(" ").normalize("NFKC"));
}
