import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const chrome = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const entry = String.raw`
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import Page from './src/pages/AiRecommendationPage.jsx';
// about:blank has no storage origin; keep all session data in this isolated fixture.
for(const name of ['sessionStorage','localStorage']){
 const data=new Map();Object.defineProperty(window,name,{value:{getItem:key=>data.get(key)??null,
 setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)}});
}
let requestCounter=0;
Object.defineProperty(crypto,'randomUUID',{value:()=> '10000000-0000-4000-8000-'+String(++requestCounter).padStart(12,'0')});
sessionStorage.setItem('housingServerSession',JSON.stringify({userId:'fake-user',token:'test-only',nickname:'테스트'}));
window.calls=[];window.listing=null;
const conversations=new Map();let counter=0;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
window.fetch=async(url,options={})=>{
 const path=String(url),body=options.body?JSON.parse(options.body):null;
 window.calls.push({path,body,method:options.method??'GET'});
 if(path==='/api/my/maru/conversations'){
  const key=id(++counter);conversations.set(key,{revision:0,conditions:{}});return json({conversation_id:key,revision:0});
 }
 if(path.startsWith('/api/my/maru/conversations/')){
  const key=path.split('/')[5],state=conversations.get(key);
  if(!state)throw Error('unknown fake conversation');
  if(!path.endsWith('/turns'))return json({conversation_id:key,...state});
  if(body.expectedRevision!==state.revision)return new Response(JSON.stringify({error_code:'REVISION_CONFLICT'}),{status:409});
  const updates={};
  if(body.message.includes('버스만'))updates.transport_mode='BUS_ONLY';
  const minutes=body.message.match(/통근\s*(\d+)분/);
  if(minutes)updates.max_commute_minutes=Number(minutes[1]);
  const conflict=Object.entries(updates).some(([field,value])=>state.conditions[field]!=null&&state.conditions[field]!==value);
  if(body.conditionDecision==='confirm'){Object.assign(state.conditions,state.proposed);state.proposed=null;}
  else if(body.conditionDecision==='cancel')state.proposed=null;
  else if(conflict)state.proposed=updates;
  else Object.assign(state.conditions,updates);
  if(state.proposed)return json({conversation_id:key,request_id:body.requestId,revision:++state.revision,
   intent:'neighborhood',status:'needs_confirmation',missing_fields:[],data:{proposed_conditions:state.proposed},message:'통근 조건 변경을 확인해 주세요.'});
  if(body.conditionDecision==='cancel')return json({conversation_id:key,request_id:body.requestId,revision:++state.revision,
   intent:'conditions',status:'ok',missing_fields:[],data:{},message:'대기 중인 변경을 취소했어요.'});
  const missing=['transport_mode','max_commute_minutes'].filter(field=>state.conditions[field]==null);
  const office=body.workplaceSelection;
  const suffix=office.workplaceName.includes('근무지B')?'B':'A';
  const data=missing.length?{}:{stage:'COMMUTE',candidates:window.emptyCandidates?[]:[{regionCode:'test-'+suffix,name:'부산 수영구 가상동'+suffix,
   latitude:office.workplaceLatitude+.001,longitude:office.workplaceLongitude+.001,status:'MATCHED',
   commute:{minutes:25,lookupStatus:'AVAILABLE',source:'ROUTE_API'}}]};
  return json({conversation_id:key,request_id:body.requestId,revision:++state.revision,condition_version:state.revision,
   intent:'neighborhood',status:missing.length?'needs_input':window.emptyCandidates?'empty':'ok',missing_fields:missing,data,
   message:missing.length?'통근 조건을 알려주세요.':'통근 조건으로 조회한 지역 후보예요.'});
 }
 if(path==='/api/recommendations/neighborhoods/stream'){
  return new Response('event: result\ndata: '+JSON.stringify({stage:'FINAL',candidates:[]})+'\n\n',
   {headers:{'Content-Type':'text/event-stream'}});
 }
 if(path.includes('/areas'))return json({});
 if(path.includes('/candidates'))return json({neighborhoods:[]});
 if(path==='/api/maru/chat/stream')return new Response('event: done\ndata: {}\n\n',
  {headers:{'Content-Type':'text/event-stream'}});
 throw Error('Unexpected fetch: '+path);
};
function Harness(){
 const [flow,setFlow]=useState({started:true,savedAnswers:[]});
 window.prepareFinal=()=>setFlow(old=>({...old,savedAnswers:[...old.savedAnswers.slice(0,4),'월세','빌라','원룸',50,1000,[]],monthlyCostLimitWon:600000}));
 window.changeWorkplace=()=>setFlow(old=>({...old,reviewIndex:0}));
 return React.createElement(Page,{flow,onFlowChange:patch=>setFlow(old=>({...old,...patch})),
  onFindListings:value=>{window.listing=value;},onBack:()=>{}});
}
createRoot(document.getElementById('root')).render(React.createElement(Harness));
`;

// The search UI still uses its original selector; only its SDK is replaced with fixed results.
const maps = `export async function loadKakaoMaps(){return {maps:{services:{Status:{OK:'OK',ZERO_RESULT:'ZERO_RESULT'},
 Geocoder:class{addressSearch(query,done){const b=query.includes('B');done([{place_name:b?'근무지B':'근무지A',
 x:b?'127.06':'129.13',y:b?'37.51':'35.17',address_name:'부산 수영구 테스트로 '+(b?'2':'1'),
 address:{region_1depth_name:'부산'}}],'OK');}},Places:class{keywordSearch(q,done){done([],'ZERO_RESULT');}}}}};}`;

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject; });
  let next = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const listener = pending.get(message.id);
    if (!listener) return;
    pending.delete(message.id);
    if (message.error) listener.reject(new Error(JSON.stringify(message.error)));
    else listener.resolve(message.result);
  };
  socket.onclose = () => { for (const item of pending.values()) item.reject(new Error("CDP closed")); pending.clear(); };
  return {
    call(method, params = {}) {
      return new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    },
    close: () => socket.close(),
  };
}

test("real React DOM shows first candidates, preserves FINAL/SSE, and resets coordinates on workplace change", {
  skip: !existsSync(chrome), timeout: 60000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), "maru-coordinator-browser-"));
  let browser, cdp;
  try {
    const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "jsx" },
      bundle: true, write: false, format: "iife", platform: "browser", define: { "process.env.NODE_ENV": '"test"' },
      loader: { ".png": "dataurl", ".css": "empty" },
      plugins: [{ name: "offline-maps", setup(api) {
        api.onResolve({ filter: /utils\/loadKakaoMaps$/ }, () => ({ path: "offline-maps", namespace: "mock" }));
        api.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: maps, loader: "js" }));
      } }],
    });
    browser = spawn(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
      "--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost", "--remote-debugging-port=0",
      "--user-data-dir=" + temp, "about:blank"], { windowsHide: true, stdio: "ignore" });
    const activePort = join(temp, "DevToolsActivePort");
    const startup = Date.now();
    while (!existsSync(activePort)) {
      if (Date.now() - startup > 15000 || browser.exitCode != null) throw new Error("Isolated headless Chrome did not start");
      await delay(50);
    }
    const port = (await readFile(activePort, "utf8")).split("\n")[0];
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    cdp = await connect(tabs.find(tab => tab.type === "page").webSocketDebuggerUrl);
    await cdp.call("Page.enable");
    await cdp.call("Network.enable");
    await cdp.call("Network.setBlockedURLs", { urls: ["http://*", "https://*"] });
    const frame = (await cdp.call("Page.getFrameTree")).frameTree.frame.id;
    const css = await readFile("src/styles/theme.css", "utf8") + "\n" + await readFile("src/pages/AiRecommendationPage.css", "utf8");
    const js = bundle.outputFiles[0].text.replaceAll("</script", "<\\/script");
    await cdp.call("Page.setDocumentContent", { frameId: frame, html: `<html lang="ko"><head><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>` });
    const evaluate = async expression => {
      const result = await cdp.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ": " + result.exceptionDetails.exception?.description);
      return result.result.value;
    };
    const wait = async expression => {
      const start = Date.now();
      while (!await evaluate(expression)) {
        if (Date.now() - start > 7000) throw new Error("UI wait failed: " + expression + "\n" + await evaluate("document.body.innerText"));
        await delay(30);
      }
    };
    const click = async text => {
      await wait(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`);
      await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled).click()`);
    };
    const search = async name => {
      await wait(`Boolean(document.querySelector('input[aria-label="마루에게 답하기"]'))`);
      await evaluate(`(()=>{const input=document.querySelector('input[aria-label="마루에게 답하기"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(name)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await delay(30);
      await evaluate(`document.querySelector('input[aria-label="마루에게 답하기"]').form.requestSubmit()`);
      await wait(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes(${JSON.stringify(name + " · ")}))`);
      await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes(${JSON.stringify(name + " · ")})).click()`);
    };
    await search("근무지A");
    await click("버스");
    await click("30분");
    await wait(`Boolean(document.querySelector('[aria-label="총괄 AI 1차 지역 후보"] button[aria-pressed]'))`);
    const first = await evaluate("window.calls.filter(c=>c.path.endsWith('/turns'))");
    assert.equal(first.length, 3);
    assert.deepEqual(first.map(call => call.body.expectedRevision), [0, 1, 2]);
    assert.ok(first.every(call => call.body.workplaceSelection.workplaceLatitude === 35.17));
    assert.equal(await evaluate("window.calls.filter(c=>c.path==='/api/recommendations/neighborhoods').length"), 0);
    await evaluate(`document.querySelector('[aria-label="총괄 AI 1차 지역 후보"] button[aria-pressed]').click()`);
    await click("선택한 동네 매물 보기");
    const listing = await evaluate("window.listing");
    assert.equal(listing.regionCode, "test-A");
    assert.equal(listing.latitude, 35.171);
    if (process.env.MARU_BROWSER_SCREENSHOT) {
      const screenshot = await cdp.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      await writeFile(process.env.MARU_BROWSER_SCREENSHOT, Buffer.from(screenshot.data, "base64"));
    }
    await click("통근 조건 수정");
    await click("45분");
    await click("변경 확인");
    await wait(`Boolean(document.querySelector('[aria-label="총괄 AI 1차 지역 후보"] button[aria-pressed]'))`);
    await click("통근 조건 수정");
    await click("1시간");
    await click("변경 취소");
    await wait(`Boolean(document.querySelector('[aria-label="총괄 AI 1차 지역 후보"] button[aria-pressed]'))`);
    assert.equal(await evaluate("window.calls.filter(c=>c.path.endsWith('/turns')).length"), 7);
    await click("주택·선호도 조건으로 계속");
    await evaluate("window.prepareFinal()");
    await wait("window.calls.some(c=>c.path==='/api/recommendations/neighborhoods/stream')");
    const final = await evaluate("window.calls.find(c=>c.path==='/api/recommendations/neighborhoods/stream').body");
    assert.equal(final.stage, "FINAL");
    assert.equal(final.commute.workplaceLatitude, 35.17);
    assert.equal(final.commute.workplaceLongitude, 129.13);
    assert.equal(final.commute.maxCommuteMinutes, 45);
    await evaluate("window.changeWorkplace()");
    await search("근무지B");
    await click("버스");
    await click("30분");
    await wait("document.body.innerText.includes('가상동B')");
    const turns = await evaluate("window.calls.filter(c=>c.path.endsWith('/turns'))");
    assert.equal(turns.length, 10);
    assert.ok(turns.slice(7).every(call => call.body.workplaceSelection.workplaceLatitude === 37.51
      && call.body.workplaceSelection.workplaceLongitude === 127.06));
    assert.equal(await evaluate("window.calls.filter(c=>c.path==='/api/my/maru/conversations').length"), 2);
    await evaluate("window.emptyCandidates=true");
    await click("통근 조건 수정");
    await click("45분");
    await click("변경 확인");
    await wait("document.body.innerText.includes('현재 통근 조건에 맞는 지역 후보가 없어요.')");
    assert.equal(await evaluate("document.querySelectorAll('[aria-label=\"총괄 AI 1차 지역 후보\"] button[aria-pressed]').length"), 0);
  } finally {
    if (cdp) {
      await cdp.call("Browser.close").catch(() => {});
      cdp.close();
    }
    browser?.kill();
    // Only remove this test's newly created temporary profile.
    if (dirname(resolve(temp)) === resolve(tmpdir()) && basename(temp).startsWith("maru-coordinator-browser-")) {
      await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  }
});
