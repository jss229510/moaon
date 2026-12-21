import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { getDocument, Util } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createWorker, PSM } from "tesseract.js";
import korean from "@tesseract.js-data/kor";
import { readFileSync } from "node:fs";

const attempt = Number(process.argv[2] || 0);
const input = readFileSync(0);
if (!input.length || input.length > 10485760) throw Error("size");
const pdf = input.subarray(0, 4).toString() === "%PDF";
const source = pdf ? await getDocument({ data: new Uint8Array(input), verbosity: 0,
  isEvalSupported: false, useSystemFonts: true, maxImageSize: 16000000, stopAtErrors: true }).promise : null;
const pages = source?.numPages ?? 1;
if (pages > 10) throw Error("pages");
const output = await PDFDocument.create();
let worker;
const lines = [];
const clauses = [];
const fields = {};
const font = GlobalFonts.has("Malgun Gothic") ? "Malgun Gothic" : "sans-serif";

// Rebuild the reading copy on a fresh canvas. No source pixels, attachments, text layer or EXIF are copied.
const title = /주택임대차|임대차계약서|건축물대장|등기사항|등기부등본|신고필증|이체확인증|납세증명서|공제증서|가족관계증명|재직증명|신분증|주민등록|운전면허증|소득금액증명|전입신고|확정일자|중개대상물|임대차정보|통장사본/;
const details = /보증금|관리비|월세|차임|임대차기간|계약금|중도금|잔금|주차비|특약|제\d+조|전기료|수도료|수리비|청소비|중도해지|반려|수선|임차주택|전세|공제기간|공제금액|이체금액|부여일|발급일|처리상태|거래일|유효기간/;
const privatePattern = /성명|생년|주소|소재지|계좌|연락처|서명|날인|인감|전화|주민등록번호|여권번호|등록번호|사업자|예금주|수취인|명의자|이름|임대인[:：]|임차인[:：]|[가-힣]+(?:로|길)\d+|\d+동\d+호|@|https?:|가상(?:임대|임차)|[0-9]{2,}[-.][0-9]{2,}[-.][0-9]{3,}/i;
function sensitive(s) {
  const t = s.normalize("NFKC").replace(/\s/g, "");
  return privatePattern.test(t) || /\d{7}/.test(t.replace(/(?:\d{1,3},)+\d{3}(?=원|[)]|$)/g, "").replace(/\D/g, ""))
    || /(?:임대인|임차인|중개사)[가-힣]{2,4}(?:님|씨|에게|의|과|와)/.test(t);
}
let deliveryDate;
function extract(s) {
  const t = s.replace(/\s/g, "");
  const price = t.split(/입금계좌|계좌번호|연락처|예금주/)[0].match(/(?:\d{1,3}(?:,\d{3})+|\d{4,10}(?=원)|\d+(?=만원))/)?.[0];
  if (price) {
    const amount = String(Number(price.replaceAll(",", "")) * (t.includes(price+"만원") ? 10000 : 1));
    if (/^보증금/.test(t)) fields.depositWon ??= amount;
    if (/^(차임|월세)/.test(t)) fields.monthlyRentWon ??= amount;
    if (/^(관리비|\(정액인경우\)총액)/.test(t)) fields.maintenanceFeeWon ??= amount;
    if (/^(이체금액|송금액)/.test(t)) fields.transferWon ??= amount;
  }
  if (/(임대차기간|계약기간|인도일로부터)/.test(t)) {
    const dates = [...t.matchAll(/(20\d{2})[년./-](\d{1,2})[월./-](\d{1,2})/g)]
      .map(x => [x[1], x[2].padStart(2,"0"), x[3].padStart(2,"0")].join("-"));
    if (dates.length === 2) [fields.startDate, fields.endDate] = dates;
    if (dates.length === 1 && /임대차기간.*임대인은.*일까지/.test(t)) deliveryDate = dates[0];
    if (deliveryDate && dates.length === 1 && /임차인에게인도하고.*인도일로부터/.test(t)) {
      [fields.startDate, fields.endDate] = [deliveryDate, dates[0]];
    }
  }
  if (!/[□☐]/.test(s) && !s.includes("원정") && !sensitive(s) && /^(?:※\s*기타\s*)?\d+[.)]\s*.+/.test(s)
      && /주차|공과금|관리비|수리|비용|반려|해지|청소|보증금|차임|퇴거|부담|협의|금지|실비|월세|납부/.test(s))
    clauses.push(...s.replace(/^※\s*기타\s*/, "").split(/\s+(?=\d+[.)]\s+[가-힣])/));
}
async function recognize(image) {
  worker ??= await createWorker("kor", 1, { langPath: korean.langPath, gzip: true, cacheMethod: "none" });
  await worker.setParameters({ tessedit_pageseg_mode: [PSM.AUTO, PSM.SPARSE_TEXT, PSM.SINGLE_BLOCK, PSM.AUTO][attempt] });
  const { data } = await worker.recognize(image, {}, { blocks: true });
  return (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(p => p.lines.map(line => ({
    x: line.bbox.x0, y: line.bbox.y1, h: line.bbox.y1-line.bbox.y0,
    w: line.bbox.x1-line.bbox.x0, text: line.text.trim()
  }))));
}
function group(items) {
  const rows = [];
  for (const item of items.sort((a,b) => a.y-b.y)) {
    let row = rows.at(-1);
    if (!row || Math.abs(row.y-item.y) > 6) {
      row = { y:item.y, parts:[] };
      rows.push(row);
    }
    row.parts.push(item);
  }
  return rows.map(row => row.parts.sort((a,b)=>a.x-b.x));
}
let appendix = false;
for (let n=1; n<=pages; n++) {
  const page = source && await source.getPage(n);
  if (!page && !(input[0]===0xff && input[1]===0xd8 || input.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))))
    throw Error("format");
  const image = !page && await loadImage(input);
  const size = page ? page.getViewport({scale:1}) : image;
  const scale = [1900,2050,1750,2200][attempt]/Math.max(size.width,size.height);
  const view = page && page.getViewport({scale});
  const width = Math.round(size.width*scale), height = Math.round(size.height*scale);
  if (!(Math.min(width,height)>180)) throw Error("dimensions");
  const render = createCanvas(width,height), ctx = render.getContext("2d");
  let items = [];
  if (page && attempt === 0) {
    const content = await page.getTextContent();
    items = content.items.filter(t => t.str?.trim()).map(t => {
      const m=Util.transform(view.transform,t.transform);
      return { x:m[4], y:m[5], h:t.height*scale, w:t.width*scale, text:t.str.trim() };
    });
  }
  if (items.map(i=>i.text).join("").length < 20) {
    ctx.fillStyle="white";ctx.fillRect(0,0,width,height);
    if (page) await page.render({canvasContext:ctx,viewport:view}).promise;
    else ctx.drawImage(image,0,0,width,height);
    items = await recognize(render.toBuffer("image/png"));
  }
  if (!items.length) throw Error("unreadable");
  const clean = createCanvas(width,height), c=clean.getContext("2d");
  c.fillStyle="#fff"; c.fillRect(0,0,width,height);
  for (const parts of group(items)) {
    const text = parts.map(p=>p.text).join(" ").trim().normalize("NFKC");
    const compact=text.replace(/\s/g,"");
    lines.push(text);
    if (/^(?:\[?별지\d+|계약갱신거절통지서)/.test(compact)) appendix = true;
    if (!appendix) extract(text);
    const hide = sensitive(text) || !(title.test(compact) || details.test(compact) ||
      /^(\d+[.)]|[①-⑳])/.test(compact) && /임차|계약|납부|퇴거|실비|수리|주차|반려/.test(compact));
    // Never reprint the account details that can share a line with the rent.
    const amount = !appendix && hide && (/^(차임|월세)/.test(compact) ? ["월세",fields.monthlyRentWon]
      : /^\(정액인경우\)총액/.test(compact) ? ["관리비",fields.maintenanceFeeWon] : null);
    if (amount?.[1] && /^[1-9]\d{0,8}$/.test(amount[1]) && compact.includes(Number(amount[1]).toLocaleString("en-US"))) {
      c.font='23px "' + font + '"'; c.fillStyle="#151924";
      c.fillText(amount[0]+"   "+Number(amount[1]).toLocaleString("en-US")+"원",parts[0].x,parts[0].y);
      continue;
    }
    for (const {x,y,h,w,text:word} of parts) {
      const px=Math.min(48,Math.max(10,h));
      if (hide) {c.fillStyle="#414751"; c.fillRect(x,y-px*.8,Math.max(w,8),px*.84);}
      else {
        c.font=px+'px "' + font + '"'; c.fillStyle="#151924"; c.fillText(word,x,y,Math.max(w,6));
      }
    }
  }
  c.fillStyle="#42536d";c.font='14px "' + font + '"';c.fillText("MOAON  ·  마스킹 열람본   "+n+" / "+pages,16,height-8);
  const png = await output.embedPng(clean.toBuffer("image/png"));
  const dst = output.addPage([width/2,height/2]);
  dst.drawImage(png,{x:0,y:0,width:width/2,height:height/2});
  page?.cleanup();
}
await worker?.terminate();
await source?.destroy();
if (clauses.length) fields.specialClauses=clauses.join("\n").slice(0,3000);
if (fields.monthlyRentWon && Number(fields.monthlyRentWon)>0) fields.leaseType="MONTHLY";
const pdfBytes = await output.save();
if (pdfBytes.length > 10485760) throw Error("large");
process.stdout.write(JSON.stringify({ text:lines.join("\n").slice(0,80000), fields,
  pdf:Buffer.from(pdfBytes).toString("base64") }));
