import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { build } from "esbuild";
import { chrome, withBrowser } from "../maru/testBrowser.js";

const fixture = `
import React from "react";
import {createRoot} from "react-dom/client";
import App from "./src/App.jsx";
for (const name of ["sessionStorage","localStorage"]) {
  const values = new Map();
  Object.defineProperty(window,name,{value:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)}});
}
sessionStorage.setItem("housingServerSession",JSON.stringify({userId:"test",nickname:"테스트",token:"test"}));
history.replaceState({passNavigation:{step:"moving-journey",journeyView:-1,depth:0}},"");
window.calls=[];
window.confirm=()=>true;
const fileId="test.pdf";
const home={id:"test-home",title:"테스트 주거지",address:"부산 수영구",sourceKind:"RENTAL_TRANSACTION",deposit:1000,rent:50};
const route={agent:"clarify",document:"lease",excluded_topics:["보증금"]};
const tasks=new Map();
window.fetch=async(url,options={})=>{
  const path=String(url), body=options.body && JSON.parse(options.body);
  window.calls.push({path,body});
  let value={};
  if(path.endsWith("/journey/memory")) {
    if(body.action==="list") value={pending:Array.from(tasks,([id,{kind,label}])=>({id,kind,label}))};
    if(body.action==="lookup") value={pending:[],saved:[]};
    if(body.action==="checkpoint") tasks.set(body.taskId,body.point);
    if(body.action==="resume") value={point:tasks.get(body.taskId)};
  }
  if(path.endsWith("/journey/route")) value=route;
  if(path.endsWith("/state/journey")) value={area:{city:"부산",name:"수영구"},dates:{},regions:{"부산 수영구":{homes:[home],selectedId:home.id,progress:{}}}};
  if(path.endsWith("/contract-files")) value=[{fileId,originalName:"가상계약서.pdf",size:1000,progress:{itemId:"2",stage:"CONTRACT",classificationStatus:"COMPLETED",ocrStatus:"COMPLETED",documentTypeCode:"LEASE_CONTRACT",detailedAnalysisAllowed:true}}];
  if(path.endsWith("/contract-files/checklist"))value=[{itemId:"2",targets:{"2":["LEASE_CONTRACT"]},fields:[]}];
  if(path.endsWith("/contract-files/checklist-status"))value={items:{"2":"VERIFIED"},taxParts:{}};
  if(path.endsWith("/state/documents"))value={_fileTypes:{[fileId]:2}};
  if(window.testResponse) {
    const override=await window.testResponse(path,value);
    if(override) return override;
  }
  if(path.endsWith("/test.pdf"))return new Response(new Blob(["test"],{type:"application/pdf"}));
  if(path.includes("/test.pdf/analysis") || path.includes("/analyze?"))value={warnings:[],summary:"가상 분석 완료"};
  if(path.endsWith("/selected-home"))value={selected_property:{id:home.id,deposit_won:10000000,monthly_rent_won:500000},policies:[]};
  return Response.json(value);
};
createRoot(document.getElementById("root")).render(<App/>);
`;

async function reviewScreen(entry, check, styles = false) {
  const bundle = await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    format:"iife",outdir:"dist",define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":styles?"css":"empty"}});
  const css = styles ? "*{box-sizing:border-box}" + bundle.outputFiles.find(file=>file.path.endsWith(".css")).text : "";
  await withBrowser(bundle, check, css);
}

async function typeValue(evaluate, label, value) {
  await evaluate(`(()=>{const input=document.querySelector('input[aria-label="'+${JSON.stringify(label)}+'"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});
    input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

test("StrictMode에서도 같은 여정의 검색과 정책 요청을 한 번씩만 보낸다", {skip:!existsSync(chrome)}, async()=>{
  const entry=fixture.replace("<App/>", "<React.StrictMode><App/></React.StrictMode>")
    .replace('step:"moving-journey",journeyView:-1',
      'step:"journey-analysis",journeyView:-1,agentRequest:{agent:"homes",searchMode:"direct",region:"부산 수영구",text:"월세",workflowId:"fixture-run"}')
    .replace('if(path.endsWith("/journey/route"))', `if(path.endsWith("/journey/listings")) return Response.json({
      listings:[{id:home.id,title:home.title,region:home.address,sourceKind:"RENTAL_TRANSACTION",
        leaseType:"MONTHLY",depositWon:10000000,monthlyRentWon:500000}]});
      if(path.endsWith("/journey/route"))`);
  await reviewScreen(entry, async({evaluate,wait,click})=>{
    await wait("window.calls.some(c=>c.path.endsWith('/journey/listings'))");
    await wait("document.querySelector('.direct-panel [aria-pressed]')");
    await evaluate("document.querySelector('.direct-panel [aria-pressed]').click()");
    await click("이 매물 선택해 두기");
    await click("선택한 집의 정책 화면 열기");
    await click("이 집으로 받을 수 있는 정책 분석하기");
    await wait("window.calls.some(c=>c.path.endsWith('/selected-home'))");
    const sent = await evaluate("window.calls.filter(c=>c.path.endsWith('/journey/listings') || c.path.endsWith('/selected-home')).map(c=>c.body.workflow_id || c.body.workflowId)");
    assert.deepEqual(sent, ["fixture-run", "fixture-run"]);
  });
});

test("근무 지역 버튼은 저장된 근무지로 실거래 검색을 실행한다", {skip:!existsSync(chrome)}, async()=>{
  await reviewScreen(fixture.replace("journeyView:-1","journeyView:1"), async({wait,click,evaluate})=>{
    await evaluate(`window.testResponse = path => {
      if(path.endsWith("/first-stage-preparation")) return Response.json({status:"ready",candidates:[{sido:"부산광역시",sigungu:"수영구"}]});
      if(path.endsWith("/journey/listings")) return Response.json({listings:[]});
    }`);
    await click("근무 지역 기준 매물 찾기");
    await wait("window.calls.some(x=>x.path.endsWith('/journey/listings'))");
    assert.match(await evaluate("window.calls.find(x=>x.path.endsWith('/journey/listings')).body.region"), /수영구/);
    assert.equal(await evaluate("window.calls.some(x=>x.path.endsWith('/conversations'))"),false);
  });
});

test("정책 화면의 후속 채팅에서 계약 담당자에게 새 요청과 제외 조건을 전달한다", {skip:!existsSync(chrome)}, async()=>{
  await reviewScreen(fixture.replace("journeyView:-1","journeyView:6"), async({wait,click,evaluate})=>{
    await click("마루와 대화");
    await typeValue(evaluate,"마루 대화 입력","보증금 빼고 계약서 특약 검토");
    await evaluate("document.querySelector('.agent-dialog form button').click()");
    await wait("document.querySelector('.agent-dialog .agent-action')");
    await evaluate("Array.from(document.querySelectorAll('.agent-dialog .agent-action')).find(b=>b.textContent.includes('계약서 검토')).click()");
    await click("계약서 요약");
    await wait("window.calls.some(x=>x.path.includes('/analyze?'))");
    assert.deepEqual(await evaluate("window.calls.find(x=>x.path.includes('/analyze?')).body"),
      {userRequest:"보증금 빼고 계약서 특약 검토",excludedTopics:["보증금"]});
  });
});

test("A집 저장 완료가 늦게 도착해도 B집 선택과 정책 인계가 유지된다", {skip:!existsSync(chrome)}, async()=>{
  const entry = fixture.replace("journeyView:-1", 'journeyView:2,agentRequest:{agent:"homes",workflowId:"fixture-run"}')
    .replace("homes:[home],selectedId:home.id", 'homes:[home,{...home,id:"second",title:"B집",deposit:500,rent:42}],selectedId:null')
    .replace('if(body.action==="list")', 'if(body.action==="confirm") return new Promise(resolve=>{window.finishA=()=>resolve(Response.json({completed:true}));}); if(body.action==="list")');
  await reviewScreen(entry, async({wait,evaluate,click})=>{
    const cards = "document.querySelectorAll('input[name=journey-compare-pick]')";
    await wait(cards+".length===2");
    await evaluate(cards+"[0].click()");
    await click("이 매물 선택해 두기");
    await wait("typeof window.finishA==='function'");
    await evaluate(cards+"[1].click()");
    await wait("history.state.passNavigation.taskDetail?.pickedId==='second'");
    await evaluate("window.finishA()");
    await wait("window.calls.some(c=>c.body?.action==='checkpoint' && c.body.point.pickedId==='second')");
    assert.ok(await evaluate(cards+"[1].checked"));
    await click("선택한 집의 정책 화면 열기");
    await click("이 집으로 받을 수 있는 정책 분석하기");
    await wait("window.calls.some(c=>c.path.endsWith('/policies/selected-home'))");
    const data=await evaluate("window.calls.find(c=>c.path.endsWith('/policies/selected-home')).body");
    assert.equal(data.selectedId,"second");
    assert.equal(data.workflowId,"fixture-run");
  });
});

test("비교 중인 매물이 없어지면 다른 집을 대신 저장하거나 정책 화면을 열지 않는다", {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(fixture.replace("journeyView:-1",'journeyView:2,taskDetail:{pickedId:"removed"}'),async({wait,evaluate})=>{
    await wait("document.querySelector('.journey-compare-footer') && document.querySelector('input[name=journey-compare-pick]')");
    assert.ok(await evaluate("document.querySelector('.journey-compare-footer .journey-primary').disabled"));
    assert.ok(await evaluate("!document.querySelector('input[name=journey-compare-pick]:checked')"));
    await evaluate("document.querySelector('input[name=journey-compare-pick]').click()");
    await wait("!document.querySelector('.journey-compare-footer .journey-primary').disabled");
    assert.equal(await evaluate("history.state.passNavigation.taskDetail.pickedId"),"test-home");
  });
});

const contractEntry = fixture.replace("journeyView:-1", 'journeyView:3,agentRequest:{agent:"contract",document:"lease"}');

test("이사 여정과 헤더 서류 검토에서 체크리스트를 접어도 진행률과 체크 상태가 유지된다",
  {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(contractEntry,async({wait,click,evaluate})=>{
    for (const page of ["is-embedded","is-standalone"]) {
      if (page==="is-standalone") await click("서류 검토");
      await wait(`document.querySelector('.doc-page.${page} .doc-check-head[aria-expanded=true]')`);
      await evaluate("document.querySelectorAll('.doc-steps button')[1].click()");
      await wait("document.querySelector('.doc-check-head')?.innerText.includes('1 / 5')");
      await evaluate("document.querySelector('.doc-check-head').click()");
      await wait("document.querySelector('.doc-check-head[aria-expanded=false]')");
      assert.ok(await evaluate("document.querySelector('.doc-check-body').hidden && document.querySelector('.doc-progress').offsetHeight>0"));
      await evaluate("document.querySelectorAll('.doc-steps button')[0].click()");
      await wait("document.querySelector('.doc-check-head[aria-expanded=true]')");
      await evaluate("document.querySelectorAll('.doc-steps button')[1].click()");
      await wait("document.querySelector('.doc-check-body[hidden]')");
      await evaluate("document.querySelector('.doc-check-head').click()");
      await wait("document.querySelector('.doc-check-body:not([hidden]) .doc-check-row[data-status=VERIFIED] input')?.checked");
    }
  },true);
});

test("헤더 서류 검토에서도 같은 화면에서 열람·업로드하고 내 서류 아래에 체크리스트를 표시한다",
  {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(contractEntry,async({wait,click,evaluate,cdp})=>{
    await cdp.call("Emulation.setDeviceMetricsOverride",{width:1366,height:768,deviceScaleFactor:1,mobile:false});
    await wait("document.querySelector('.doc-page.is-embedded')");
    await click("서류 검토");
    await wait("document.querySelector('.doc-page.is-standalone .doc-library')");
    assert.ok(await evaluate(`(()=>{
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const pane = rect('.doc-original-pane'), upload = rect('.doc-upload-zone'), files = rect('.doc-library');
      return pane.bottom <= upload.top && pane.right <= files.left && files.bottom <= rect('.doc-stages').top
        && document.querySelectorAll('.doc-upload-zone').length === 1;
    })()`));
    await click("미리보기");
    await wait("document.querySelector('.doc-original-pane iframe')?.src.startsWith('blob:')");
    assert.equal(await evaluate("document.querySelector('.doc-original-pane header span').innerText"),"가상계약서.pdf");
    await cdp.call("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
    assert.equal(await evaluate("window.innerWidth"),390);
    assert.ok(await evaluate("document.querySelector('.doc-upload-zone').getBoundingClientRect().bottom <= document.querySelector('.doc-library').getBoundingClientRect().top"));
  },true);
});

const uploadEntry = contractEntry.replace("<App/>","<React.StrictMode><App/></React.StrictMode>")
  .replace('document:"lease"', 'document:"lease",text:"수리만 봐줘",excluded_topics:["보증금"]')
  .replace("options.body && JSON.parse(options.body)", "typeof options.body==='string' && JSON.parse(options.body)")
  .replace("createRoot(document", `
    let counter=0;
    if(!crypto.randomUUID)crypto.randomUUID=()=>String(++counter);
    window.upload=(...names)=>{
      const input=document.querySelector('.doc-main-grid input[type=file][multiple]');
      const files=new DataTransfer();
      for(const name of names) files.items.add(new File(["synthetic"],name,{type:"application/pdf"}));
      input.files=files.files;
      input.dispatchEvent(new Event("change",{bubbles:true}));
    };
    const types={lease:"LEASE_CONTRACT",registry:"REAL_ESTATE_REGISTER",building:"BUILDING_REGISTER",other:"RESIDENT_REGISTRATION",
      identity:"IDENTITY_DOCUMENT",unknown:"UNKNOWN"};
    const targets={lease:"2",registry:"registry",building:"building",other:"1"};
    const stored={};
    window.testResponse=(path,value)=>{
      const {body}=window.calls.at(-1);
      if(path.endsWith("/contract-files/checklist"))return Response.json([...value,
        {itemId:"1",targets:{"1":["RESIDENT_REGISTRATION"]},fields:[]},
        {itemId:"0",targets:{"0":["IDENTITY_DOCUMENT"]},fields:[]},
        {itemId:"landlord",targets:{landlord:["IDENTITY_DOCUMENT"]},fields:[]}]);
      if(path.endsWith("/contract-files"))return Response.json([...value,...Object.values(stored)]);
      if(path.includes("/drafts") && !path.includes("/drafts/")){
        const id=window.names.shift();
        return Response.json({id,retryCount:0,fields:{},classification:{documentTypeCode:types[id],documentName:id,needsReview:false}});
      }
      if(path.endsWith("/confirm")){
        if(window.rejectSave)return Response.json({message:"저장 거절"},{status:400});
        const id=body.id, fileId=id+".pdf";
        stored[fileId]={fileId,originalName:fileId,size:200,verification:{confirmed:true,retryCount:0,correctedFields:[]},
          progress:{stage:id==="lease"?"CONTRACT":"PRE_CONTRACT",itemId:targets[id]??null,documentTypeCode:types[id],
          classificationStatus:"COMPLETED",ocrStatus:"COMPLETED",detailedAnalysisAllowed:["lease","registry","building"].includes(id)}};
        return Response.json(stored[fileId]);
      }
      if(path.includes("/risk-jobs/")){
        const id=path.split("/").at(-3);
        const ticket={document_id:id,job_id:"job",request_id:path.split("/").at(-1)};
        if(window.failJob)return Response.json({...ticket,status:"FAILED",message:"분석 실패"});
        if(window.poll && !path.endsWith("/job"))return Response.json({...ticket,status:"PROCESSING"});
        return Response.json({...ticket,status:"COMPLETED",result:{summary:"접수 응답",partial:false}});
      }
      if(path.includes("/maru/contract-files/") && path.includes("/analysis?")){
        if(window.failRead)return new Response("",{status:503});
        const id=path.split("/").at(-2);
        return Response.json({source:"OCR_AGENT",partial:false,documentTypeCode:stored[id].progress.documentTypeCode,summary:id+" 저장 결과"});
      }
    };
    createRoot(document`);

test("일괄 업로드에서 등본은 자동 연결하고 신분증만 용도를 묻고 미분류 서류는 자동 체크하지 않는다",
  {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(uploadEntry,async({wait,evaluate,click})=>{
    await wait("document.querySelector('.doc-upload-zone button:not(:disabled)')");
    assert.equal(await evaluate("document.querySelectorAll('.doc-upload-zone select').length"),0);
    await evaluate("window.names=['other','identity','unknown'];window.upload('other.pdf','identity.pdf','unknown.pdf')");
    await wait("document.querySelector('.mo-fields h3')?.innerText==='other'");
    const options = () => evaluate(`Array.from(document.querySelectorAll('.mo-review [aria-label="서류 사용 목적"] option'),o=>o.value)`);
    assert.deepEqual(await options(),[]);
    await evaluate("document.querySelector('.mo-confirm input').click()");
    await click("확인 및 저장");
    await wait("document.querySelector('.mo-fields h3')?.innerText==='identity'");
    assert.deepEqual(await options(),["","landlord","0"]);
    await evaluate("document.querySelector('.mo-confirm input').click()");
    assert.ok(await evaluate("document.querySelector('.mo-review .mo-primary').disabled"));
    await evaluate(`(()=>{const s=document.querySelector('.mo-review [aria-label="서류 사용 목적"]');s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await evaluate("document.querySelector('.mo-confirm input').click()");
    await click("확인 및 저장");
    await wait("document.querySelector('.mo-review')?.innerText.includes('자동 체크는 되지 않아요')");
    assert.deepEqual(await options(),[]);
    const saves=await evaluate("window.calls.filter(c=>c.path.endsWith('/state/documents') && c.body).map(c=>c.body._fileTypes)");
    assert.equal(saves.length,1);
    assert.equal(saves[0]["identity.pdf"],0);
    assert.equal(saves[0]["other.pdf"],1);
    assert.equal(await evaluate("window.calls.some(c=>c.path.includes('/drafts?itemId='))"),false);
  });
});

test("확인한 계약서를 한 번만 저장하고 기존 요청 범위로 분석한 뒤 마루에서 저장 결과를 자동 조회한다",
  {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(uploadEntry,async({wait,evaluate,click})=>{
    await wait("document.querySelector('.doc-upload-zone button:not(:disabled)')");
    await evaluate("window.names=['lease'];window.poll=true;window.upload('lease.pdf')");
    await wait("document.querySelector('.mo-analysis-choice')");
    assert.ok(await evaluate("document.querySelector('.mo-review .mo-primary').disabled"));
    await evaluate("document.querySelector('.mo-confirm input').click();window.rejectSave=true");
    await click("저장 및 분석");
    await wait("document.querySelector('.mo-review [role=alert]')?.innerText.includes('저장 거절')");
    assert.equal(await evaluate("window.calls.filter(c=>c.path.includes('/risk-jobs/')).length"),0);
    await evaluate("window.rejectSave=false;const b=document.querySelector('.mo-review .mo-primary');b.click();b.click()");
    await wait("document.querySelector('.agent-dialog[open]')?.innerText.includes('위험 분석 중')");
    await wait("document.querySelector('.agent-dialog[open] .risk-result')?.innerText.includes('lease.pdf 저장 결과')");
    const calls=await evaluate("window.calls.filter(c=>/confirm$|risk-jobs|analysis\\?/.test(c.path))");
    assert.equal(calls.length,5);
    assert.match(calls[2].path,/lease\.pdf\/risk-jobs/);
    assert.deepEqual(calls[2].body,{userRequest:"수리만 봐줘",excludedTopics:["보증금"]});
    assert.match(calls[3].path,/risk-jobs\/job$/);
    assert.match(decodeURIComponent(calls[4].path),/maru\/contract-files\/lease.pdf\/analysis\?source=risk&exclude=보증금/);
  },true);
});

test("여러 서류는 앞선 분석이 끝난 뒤 다음 서류를 접수하고 각 결과를 표시한다", {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(uploadEntry.replace('document:"lease"', 'document:null'),async({wait,evaluate,click})=>{
    await wait("document.querySelector('.doc-upload-zone button:not(:disabled)')");
    await evaluate("window.names=['building','registry'];window.poll=true;window.upload('building.pdf','registry.pdf')");
    for(const name of ["building","registry"]) {
      await wait("document.querySelector('.mo-fields h3')?.innerText==='"+name+"'");
      await evaluate("document.querySelector('.mo-confirm input').click()");
      await click("저장 및 분석");
    }
    await wait("document.querySelector('.agent-dialog[open]')?.innerText.includes('분석 순서')");
    await evaluate("window.poll=false");
    await wait("document.querySelectorAll('.agent-dialog[open] .risk-result').length===2");
    const jobs=await evaluate("window.calls.filter(c=>c.path.includes('/risk-jobs/')).map(c=>c.path.split('/').at(-3))");
    assert.deepEqual(jobs,["building.pdf","building.pdf","registry.pdf"]);
    assert.match(await evaluate("document.querySelector('.agent-dialog').innerText"),/building.pdf 저장 결과[\s\S]*registry.pdf 저장 결과/);
  });
});

test("저장만 선택하거나 일반 서류를 올리면 분석 없이 저장한다", {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(uploadEntry.replace('document:"lease"', 'document:null'),async({wait,evaluate,click})=>{
    await wait("document.querySelector('.doc-upload-zone button:not(:disabled)')");
    await evaluate("window.names=['building','other'];window.upload('building.pdf','other.pdf')");
    await wait("document.querySelector('.mo-analysis-choice')");
    await evaluate("document.querySelector('.mo-confirm input').click()");
    await click("저장만");
    await wait("document.querySelector('.mo-fields h3')?.innerText==='other'");
    assert.ok(await evaluate("!document.querySelector('.mo-analysis-choice')"));
    await evaluate("document.querySelector('.mo-confirm input').click()");
    await click("확인 및 저장");
    await wait("document.querySelector('.agent-dialog[open]')");
    assert.equal(await evaluate("window.calls.filter(c=>c.path.endsWith('/confirm')).length"),2);
    assert.ok(!await evaluate("window.calls.some(c=>c.path.includes('/risk-jobs/'))"));
  });
});

test("분석 실패 시 저장한 등기부를 재사용하고 결과 조회 재시도는 추론을 반복하지 않는다",
  {skip:!existsSync(chrome)},async()=>{
  await reviewScreen(uploadEntry.replace('document:"lease"', 'document:null'),async({wait,evaluate,click})=>{
    await wait("document.querySelector('.doc-upload-zone button:not(:disabled)')");
    await evaluate("window.names=['registry'];window.failJob=true;window.upload('registry.pdf')");
    await wait("document.querySelector('.mo-analysis-choice')");
    await evaluate("document.querySelector('.mo-confirm input').click()");
    await click("저장 및 분석");
    await wait("document.querySelector('.agent-dialog[open]')?.innerText.includes('분석 실패')");
    await evaluate("window.failJob=false;window.failRead=true");
    await click("저장한 서류로 다시 시도");
    await wait("document.querySelector('.agent-dialog[open]')?.innerText.includes('결과를 읽지 못했어요')");
    await evaluate("window.failRead=false");
    await click("결과 다시 조회");
    await wait("document.querySelector('.agent-dialog[open] .risk-result')?.innerText.includes('registry.pdf 저장 결과')");
    assert.equal(await evaluate("window.calls.filter(c=>c.path.endsWith('/confirm')).length"),1);
    assert.equal(await evaluate("window.calls.filter(c=>c.path.includes('/risk-jobs/')).length"),2);
  });
});

const savedAnswer = "document.querySelector('.agent-dialog[open] .saved-lease')";
async function askMaru(evaluate, text) {
  await typeValue(evaluate, "마루 대화 입력", text);
  await evaluate("document.querySelector('.agent-dialog form button').click()");
}

test("서류 질문만 총괄의 조회 경로로 보내고 세목과 분석 근거를 구분한다", {skip:!existsSync(chrome)}, async()=>{
  const entry = contractEntry.replace("createRoot(document", `window.testResponse=(path,value)=>{
    if(!path.includes("/my/maru/contract-files"))return;
    if(path.endsWith("/checklist-status"))return Response.json({items:{tax:"MANUAL"},taxParts:{nationalTax:"VERIFIED",localTax:"MANUAL"}});
    if(path.endsWith("/contract-files"))return Response.json(["registry","building","2"].map((itemId,i)=>({
      fileId:i+".pdf",originalName:"서류"+i,risk:{full:true},progress:{...value[0].progress,itemId,
      stage:i===2?"CONTRACT":"PRE_CONTRACT",documentTypeCode:["REAL_ESTATE_REGISTER","BUILDING_REGISTER","LEASE_CONTRACT"][i],analysisStatus:"COMPLETED"}
    })));
    if(path.endsWith("/0.pdf/analysis?source=risk"))return Response.json({summary:"근저당권 설정 확인",checks:["채권최고액 확인"]});
    if(path.endsWith("/1.pdf/analysis?source=risk"))return Response.json({summary:"위반건축물",findings:[{level:"UNKNOWN",topic:"주거 목적"}]});
    if(path.endsWith("/2.pdf/analysis?source=risk"))return Response.json({summary:"특약 검토",monthlyTotal:"650,000원",warnings:[{message:"비용 전가",suggestion:"부담 범위를 협의하세요"}]});
  };createRoot(document`);
  await reviewScreen(entry, async({wait,click,evaluate})=>{
    await click("마루와 대화");
    await askMaru(evaluate,"국세랑 지방세 준비됐어?");
    await wait(savedAnswer+"?.innerText.includes('2/2 준비')");
    assert.match(await evaluate(savedAnswer+".innerText"),/국세 납세증명서 · 서류 판독 및 자동 체크 완료[\s\S]*지방세 납세증명서 · 직접 체크/);
    await askMaru(evaluate,"등기부등본 분석 결과 알려줘");
    await wait(savedAnswer+"?.innerText.includes('채권최고액 확인')");
    assert.doesNotMatch(await evaluate(savedAnswer+".innerText"), /보증금|월세/);
    await askMaru(evaluate,"건축물대장 검토 결과 보여줘");
    await wait(savedAnswer+"?.innerText.includes('주거 목적 · 판단 보류')");
    await askMaru(evaluate,"계약서 위험 분석 결과 보여줘");
    await wait(savedAnswer+"?.innerText.includes('부담 범위를 협의하세요')");
    assert.match(await evaluate(savedAnswer+".innerText"), /650,000원/);
    assert.ok(!await evaluate("window.calls.some(c=>/analyze|risk-jobs|journey\\/route/.test(c.path))"));
  });
});

test("마루가 선택한 계약서의 최신 저장값만 설명하고 후속 질문이나 닫기에서 이전 결과를 분리한다", {skip:!existsSync(chrome)}, async()=>{
  const entry = contractEntry.replace("<App/>","<React.StrictMode><App/></React.StrictMode>")
    .replace("createRoot(document", `window.testResponse=(path,value)=>{
      if(path.endsWith("/contract-files")){
        value[0].progress.analysisStatus="COMPLETED";
        value.push({...value[0], fileId:"second.pdf", originalName:"수정계약서.pdf"});
      }
      if(path.includes("/second.pdf/analysis")){
        if(window.hold) return new Promise(resolve=>window.finish=()=>resolve(Response.json({summary:"이전 응답"})));
        return Response.json({deposit:"1,000만 원",monthlyRent:window.rent||"55만 원",period:"2027년 1월부터 2년",
          warnings:[{message:"수리비 부담 확인", evidence:"수리 비용은 별도 합의한다."}]});
      }
    };createRoot(document`);
  await reviewScreen(entry, async({wait, click, evaluate, cdp}) => {
    await click("마루와 대화");
    await askMaru(evaluate,"임대차 계약서 분석결과 알려줘");
    await wait(savedAnswer+"?.innerText.includes('2건')");
    assert.equal(await evaluate("window.calls.filter(c=>c.path.includes('/analysis')).length"),0);
    await click("수정계약서.pdf");
    await wait(savedAnswer+"?.innerText.includes('보증금은 1,000만 원입니다.')");
    assert.match(await evaluate(savedAnswer+".innerText"),/월세는 55만 원입니다.[\s\S]*계약기간은 2027년 1월부터 2년입니다.[\s\S]*수리비 부담 확인/);
    await evaluate(savedAnswer+".querySelector('summary').click()");
    assert.ok(await evaluate(savedAnswer+".innerText.includes('수리 비용은 별도 합의한다.')"));
    for (const width of [1280,390]) {
      await cdp.call("Emulation.setDeviceMetricsOverride",{width,height:850,deviceScaleFactor:1,mobile:false});
      assert.ok(await evaluate("Array.from(document.querySelectorAll('.agent-dialog,.agent-thread,.saved-lease')).every(e=>e.scrollWidth<=e.clientWidth+1)"));
    }
    await evaluate("window.rent='60만 원'");
    await askMaru(evaluate,"월세만 알려줘");
    await wait(savedAnswer+"?.innerText.includes('월세는 60만 원입니다.')");
    assert.doesNotMatch(await evaluate(savedAnswer+".innerText"),/보증금|수리비|55만/);
    await askMaru(evaluate,"보증금 말고 수리 조항만 보여줘");
    await wait(savedAnswer+"?.innerText.includes('수리비 부담 확인')");
    assert.doesNotMatch(await evaluate(savedAnswer+".innerText"),/1,000|60만/);
    assert.ok(await evaluate("window.calls.some(c=>decodeURIComponent(c.path).endsWith('/second.pdf/analysis?exclude=보증금'))"));
    assert.equal(await evaluate("window.calls.filter(c=>c.path.includes('/analysis')).length"),3);
    assert.ok(await evaluate("!window.calls.some(c=>/analyze|risk-jobs|journey\\/route|test.pdf\\/analysis/.test(c.path)||JSON.stringify(c.body||{}).includes('1,000만'))"));
    await evaluate("window.hold=true");
    await askMaru(evaluate,"월세는 얼마야?");
    await wait("window.finish");
    await evaluate("document.querySelector('.agent-dialog header button').click()");
    await wait("!document.querySelector('.saved-lease')");
    await evaluate("window.finish()");
    await click("마루와 대화");
    await wait("document.querySelector('.agent-dialog[open] .contract-thread:not([hidden])')");
    assert.ok(await evaluate("!document.querySelector('.agent-dialog').textContent.includes('이전 응답') && !JSON.stringify(history.state).includes('60만 원')"));
  }, true);
});

test("저장 결과 없는 직접 체크, 진행 중, 조회 오류를 구분하고 준비율로 돌아간다", {skip:!existsSync(chrome)}, async()=>{
  const entry = contractEntry.replace("createRoot(document", `window.testResponse=(path,value)=>{
    if (path.endsWith("/checklist-status")) value.items={"2":"MANUAL"};
    if (path.endsWith("/contract-files")) {
      if(!window.state) return Response.json([]);
      if(window.state==="offline") return new Response("private server detail",{status:503});
      value[0].progress.analysisStatus=window.state;
    }
  };createRoot(document`);
  await reviewScreen(entry, async({wait,click,evaluate})=>{
    await click("마루와 대화");
    await askMaru(evaluate,"내 임대차 계약서 검토 결과 좀 보여줘");
    await wait(savedAnswer+"?.innerText.includes('직접 체크')");
    await evaluate("window.state='PROCESSING'");
    await askMaru(evaluate,"계약서 분석 결과 알려줘");
    await wait(savedAnswer+"?.innerText.includes('분석하고 있어요')");
    await evaluate("window.state='offline'");
    await askMaru(evaluate,"계약서 분석 결과 알려줘");
    await wait(savedAnswer+"?.innerText.includes('불러오지 못했어요')");
    assert.ok(await evaluate("!document.querySelector('.agent-dialog').textContent.includes('private server detail')"));
    await evaluate("window.state='COMPLETED'");
    await click("다시 조회");
    await wait(savedAnswer+"?.innerText.includes('가상 분석 완료')");
    await click("계약 준비 현황으로");
    await wait("!document.querySelector('.saved-lease') && !document.querySelector('.contract-thread').hidden");
    assert.equal(await evaluate("window.calls.filter(c=>c.path.endsWith('/analysis')).length"),1);
  });
});

test("첫 마루 입력에서도 계약서 저장 결과는 새 분석과 여정 라우팅 없이 읽는다", {skip:!existsSync(chrome)}, async()=>{
  const entry = fixture.replace("createRoot(document", `window.testResponse=(path,value)=>{
    if(path.endsWith("/contract-files")) value[0].progress.analysisStatus="COMPLETED";
  };createRoot(document`);
  await reviewScreen(entry,async({wait,evaluate})=>{
    await wait("document.querySelector('.agent-home form')");
    await typeValue(evaluate,"마루에게 요청하기","임대차계약서 분석결과 알려줘");
    await evaluate("document.querySelector('.agent-home form button').click()");
    await wait(savedAnswer+"?.innerText.includes('가상 분석 완료')");
    assert.ok(await evaluate("!window.calls.some(c=>c.path.endsWith('/journey/route')||c.path.includes('/analyze')||c.body?.action==='lookup')"));
  });
});

test("마루가 서버 준비율, 직접 체크, 혼합 세목과 판독·상세 분석을 구분한다", {skip:!existsSync(chrome)}, async()=>{
  const entry = contractEntry.replace("createRoot(document", `window.testResponse=(path,value)=>{
    if(path.endsWith("/checklist-status")) {
      if(window.failStatus) return new Response("",{status:503});
      value.items={registry:"MANUAL",building:"NEEDS_REVIEW",tax:"MANUAL","2":"VERIFIED",brokerReport:window.checked?"MANUAL":"EMPTY"};
      value.taxParts={nationalTax:"VERIFIED",localTax:"MANUAL"};
    }
    if(path.endsWith("/state/documents") && window.calls.at(-1).body) window.checked=window.calls.at(-1).body._checks.brokerReport;
    if(path.endsWith("/contract-files") && window.calls.some(x=>x.path.includes("/analyze?")))value[0].progress.analysisStatus="COMPLETED";
  };createRoot(document`);
  await reviewScreen(entry,async({wait,click,evaluate,cdp})=>{
    const chat="document.querySelector('.agent-dialog[open] [data-part=progress]')";
    await wait("document.querySelector('.doc-total')?.innerText.includes('15%')");
    assert.ok(await evaluate("!document.querySelector('.agent-dialog[open],.doc-page .doc-summary')"));
    await click("마루와 대화");
    await wait(chat+"?.innerText.includes('15%')");
    const rows = await evaluate("Object.fromEntries(Array.from("+chat+".querySelectorAll('[data-status]'),r=>[r.querySelector('b').textContent,r.querySelector('p').textContent]))");
    assert.equal(rows["등기부등본"], "사용자가 직접 체크한 서류입니다.");
    assert.equal(rows["지방세 납세증명서"],rows["등기부등본"]);
    assert.match(rows["국세 납세증명서"], /자동으로 체크/);
    assert.ok(await evaluate(chat+".innerText.includes('납세증명서 2/2 준비')"));
    assert.match(rows["건축물대장"], /확인/);
    assert.match(rows["임대차계약서"], /판독과 분류/);
    assert.ok(!await evaluate(chat+".innerText.includes('분석이 완료된 서류입니다.')"));
    assert.ok(!await evaluate("window.calls.some(x=>/analyze|analysis|risk-jobs|test.pdf/.test(x.path))"));
    await evaluate("document.querySelector('.agent-dialog header button').click()");
    await wait("!document.querySelector('.doc-check-items input[aria-label=\\\"중개대상물 확인·설명서\\\"]').disabled");
    await evaluate("document.querySelector('.doc-check-items input[aria-label=\\\"중개대상물 확인·설명서\\\"]').click()");
    await wait("document.querySelector('.doc-total')?.innerText.includes('20%')");
    await click("마루와 대화");
    await wait(chat+"?.innerText.includes('20%')");
    await evaluate("document.querySelector('.agent-dialog header button').click()");
    await click("계약서 요약");
    await wait(chat+"?.innerText.includes('분석이 완료된 서류입니다.')");
    assert.ok(await evaluate("document.querySelector('.agent-dialog [data-part=summary]').innerText.includes('가상 분석 완료')"));
    for (const width of [1280,390]) {
      await cdp.call("Emulation.setDeviceMetricsOverride",{width,height:850,deviceScaleFactor:1,mobile:false});
      assert.ok(await evaluate("Array.from(document.querySelectorAll('.agent-dialog,.agent-thread,.contract-report')).every(e=>e.scrollWidth<=e.clientWidth+1)"));
    }
    await typeValue(evaluate,"마루 대화 입력","서류 분류 결과 보여줘");
    await evaluate("document.querySelector('.agent-dialog form button').click()");
    await wait("document.querySelector('.contract-thread').dataset.first==='files'");
    await typeValue(evaluate,"마루 대화 입력","현재 계약 준비율 알려줘");
    await evaluate("document.querySelector('.agent-dialog form button').click()");
    await wait("document.querySelector('.contract-thread').dataset.first==='progress'");
    assert.ok(!await evaluate("window.calls.some(x=>x.path.endsWith('/journey/route'))"));
    await evaluate("window.failStatus=true;document.querySelector('.agent-dialog header button').click()");
    await wait("document.querySelector('.agent-launcher').getAttribute('aria-expanded')==='false'");
    await click("마루와 대화");
    await wait(chat+"?.innerText.includes('불러오지 못했어요')");
    assert.ok(!await evaluate(chat+".innerText.includes('20%')"));
    await evaluate("window.failStatus=false;"+chat+".querySelector('[role=alert] button').click()");
    await wait(chat+"?.innerText.includes('20%')");
  },true);
});

test("계약서 위험 분석은 요청 뒤 마루에만 표시하고 단계 변경 시 제거한다", {skip:!existsSync(chrome)}, async()=>{
  const entry = contractEntry.replace("createRoot(document", `if(!crypto.randomUUID) crypto.randomUUID=()=>"risk-test";
  window.testResponse=(path,value)=>{
    if(path.endsWith("/contract-files"))value[0].verification={confirmed:true,retryCount:0,correctedFields:[]};
    if(path.includes("/risk-jobs/"))return Response.json({request_id:path.split("/").at(-1),document_id:fileId,
      job_id:"sample",status:"COMPLETED",result:{summary:"수리 조항 확인",warnings:["수리 주체"],checks:["수리 기간"]}});
  };createRoot(document`);
  await reviewScreen(entry,async({wait,click,evaluate})=>{
    await click("위험 분석 시작");
    await wait("document.querySelector('.agent-dialog[open] .risk-result')?.innerText.includes('수리 조항 확인')");
    assert.ok(await evaluate("!document.querySelector('.doc-page .risk-result')"));
    assert.equal(await evaluate("window.calls.filter(x=>x.path.includes('/risk-jobs/')).length"),1);
    await evaluate("document.querySelector('.agent-dialog header button').click()");
    await evaluate("document.querySelector('.doc-steps button').click()");
    await wait("!document.querySelector('.risk-result')");
  });
});

test("계약 분석 성공 후 목록 갱신이 실패해도 원문과 요약을 확인하고 재분석하지 않는다", {skip:!existsSync(chrome)},async()=>{
  const entry=fixture.replace("journeyView:-1",'journeyView:3,agentRequest:{agent:"contract",document:"lease"}');
  await reviewScreen(entry,async({wait,click,evaluate})=>{
    await wait("document.querySelector('.doc-file-list button')");
    await evaluate("window.testResponse=path=>path.endsWith('/contract-files') && new Response('',{status:503})");
    await click("계약서 요약");
    await wait("document.querySelector('.doc-review-results') && history.state.passNavigation.documentPoint?.analysis");
    assert.ok(await evaluate("document.querySelector('.doc-error').textContent.includes('목록')"));
    assert.ok(await evaluate("document.querySelector('iframe[title=\"가상계약서.pdf 원문\"]')!==null"));
    assert.equal(await evaluate("window.calls.filter(x=>x.path.includes('/analyze?')).length"),1);
  });
});

test("같은 정책의 다른 가정 금액은 두 열로 비교하고 같은 금액의 재추가는 막는다", {skip:!existsSync(chrome)},async()=>{
  const entry=fixture.replace("journeyView:-1","journeyView:6").replace("deposit:1000,rent:50","deposit:1000,rent:50,maintenance:5");
  await reviewScreen(entry,async({wait,click,evaluate})=>{
    await wait("document.body.innerText.includes('이 집으로 받을 수 있는 정책 분석하기')");
    await evaluate(`window.testResponse=path=>path.endsWith('/selected-home') && Response.json({
      selected_property:{id:'test-home',deposit_won:10000000,monthly_rent_won:500000},
      policies:[{id:'grant',title:'월세 지원',checks:[],evidence:[],eligibility:'needs_check',support_months:6,one_time_support_won:0}]})`);
    await click("이 집으로 받을 수 있는 정책 분석하기");
    await wait("document.querySelector('input[aria-label=\"월세 지원 검토 선택\"]')");
    await evaluate("document.querySelector('input[aria-label=\"월세 지원 검토 선택\"]').click()");
    await evaluate("document.querySelector('.jpa-assumptions summary').click()");
    for (const value of ["100000","200000","200000"]) {
      await typeValue(evaluate,"월세 지원 매달 월세에서 줄어드는 금액",value);
      await click("현재 조합 비교에 담기");
    }
    assert.equal(await evaluate("document.querySelectorAll('.jpa-compare th[scope=col]').length"),4);
    const table=await evaluate("document.querySelector('.jpa-compare').innerText");
    assert.match(table,/60만 원/);
    assert.match(table,/120만 원/);
    assert.match(await evaluate("document.querySelector('.jpa-combination-note').textContent"),/이미/);
  });
});

test("채팅에서 저장 매물과 진행 중 정책을 구분하고 확인 후에만 정책 작업을 재개한다", {skip:!existsSync(chrome)}, async()=>{
  const bundle=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    format:"iife",define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":"empty"}});
  await withBrowser(bundle,async({evaluate, wait, click})=>{
    await wait("document.querySelector('.agent-request input')");
    await evaluate(`window.testResponse=(path)=>{
      const cmd=window.calls.at(-1).body;
      if(!path.endsWith('/journey/memory')) return;
      if(cmd.action==='lookup') return Response.json({pending:[{id:'task',kind:'policy',label:'월세 지원'}],
        saved:[{kind:'homes',id:'test-home',title:'테스트 주거지',region:'부산 수영구',rent:50,deposit:1000}]});
      if(cmd.action==='resume') return Response.json({point:{kind:'policy',view:6,homeId:'test-home',agentRequest:{agent:'policy',text:'대출 제외',excluded_topics:['대출']}}});
    }`);
    await evaluate(`(()=>{const el=document.querySelector('.agent-request input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'테스트 주거지');
      el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate("document.querySelector('.agent-request button').click()");
    await wait("document.body.innerText.includes('월세 지원 이어서 하기') && document.body.innerText.includes('보증금 1000만원')");
    assert.equal(await evaluate("window.calls.some(x=>x.body?.action==='resume'||x.path.endsWith('/route')||x.path.endsWith('/selected-home'))"),false);
    await click("닫기");
    assert.equal(await evaluate("history.state.passNavigation.journeyView"),-1);
    await evaluate("document.querySelector('.agent-request button').click()");
    await click("월세 지원 이어서 하기");
    await wait("history.state.passNavigation.journeyView===6 && document.body.innerText.includes('대출 제외')");
    assert.equal(await evaluate("window.calls.filter(x=>x.body?.action==='resume').length"),1);
    assert.equal(await evaluate("window.calls.some(x=>x.path.endsWith('/route')||x.path.endsWith('/selected-home'))"),false);
  });
});

test("정책 저장 실패 후 선택은 남고 재시도와 DB 확인이 끝나야 대화를 정리한다", {skip:!existsSync(chrome)}, async()=>{
  const entry=fixture.replace("journeyView:-1",'journeyView:6,agentRequest:{agent:"policy",text:"월세 지원",excluded_topics:["대출"]}');
  const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    format:"iife",define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":"empty"}});
  await withBrowser(bundle,async({evaluate,wait,click})=>{
    await wait("document.body.innerText.includes('이 집으로 받을 수 있는 정책 분석하기')");
    await evaluate(`window.testResponse=(path)=>{
      const cmd=window.calls.at(-1).body;
      if(path.endsWith('/selected-home')) return Response.json({selected_property:{id:'test-home',deposit_won:10000000,monthly_rent_won:500000},
        policies:[{id:'p1',title:'청년 지원',checks:[],evidence:[],eligibility:'needs_check'}]});
      if(path.endsWith('/savedPolicies/append')) return window.allowSave ? Response.json(['p1']) : Response.json({}, {status:503});
      if(path.endsWith('/journey/memory') && cmd.action==='list') {
        const other={id:'other',kind:'homes',label:'다른 매물 비교'};
        const checkpoint=window.calls.findLast(x=>x.body?.action==='checkpoint' && x.body?.point?.policies?.p1);
        return Response.json({pending:window.confirmedSave ? [other] : [other,{id:checkpoint.body.taskId,kind:'policy',label:'청년 지원'}]});
      }
      if(path.endsWith('/journey/memory') && cmd.action==='lookup') {
        const checkpoint=window.calls.findLast(x=>x.body?.action==='checkpoint' && x.body?.point?.policies?.p1);
        return Response.json({pending:[{id:checkpoint.body.taskId,kind:'policy',label:'청년 지원'}],saved:[]});
      }
      if(path.endsWith('/journey/memory') && cmd.action==='confirm') {
        window.confirmedSave=window.allowSave && window.calls.some(x=>x.body?.policyTaskReceipts?.[cmd.taskId]?.ids.includes('p1'));
        return Response.json({completed:window.confirmedSave});
      }
    }`);
    await click("이 집으로 받을 수 있는 정책 분석하기");
    await wait("document.querySelector('input[aria-label=\"청년 지원 검토 선택\"]')");
    await evaluate("document.querySelector('input[aria-label=\"청년 지원 검토 선택\"]').click()");
    await click("관심 정책으로 저장");
    await wait("document.body.innerText.includes('저장하지 못했어요')");
    assert.equal(await evaluate("history.state.passNavigation.taskDetail.policies.p1"),"청년 지원");
    assert.equal(await evaluate("window.calls.some(x=>x.body?.action==='confirm')"),false);
    await click("이사 여정");
    await wait("document.querySelector('.agent-request input')");
    assert.equal(await evaluate("document.querySelector('.agent-pending').open"),false);
    await click("대화 목록");
    await wait("document.querySelector('.agent-pending')?.innerText.includes('청년 지원')");
    assert.ok(await evaluate("document.querySelector('.agent-pending').innerText.includes('다른 매물 비교')"));
    await evaluate("document.querySelector('button[aria-label=\"대화 목록 닫기\"]').click()");
    await wait("document.querySelector('.agent-pending-toggle').getAttribute('aria-expanded')==='false'");
    await evaluate(`(()=>{const input=document.querySelector('.agent-request input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'청년 지원');
      input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate("document.querySelector('.agent-request button').click()");
    await wait("document.body.innerText.includes('청년 지원 이어서 하기')");
    assert.equal(await evaluate("window.calls.some(x=>x.body?.action==='resume')"),false);
    assert.equal(await evaluate("document.body.innerText.includes('새로 찾기')"),false);
    await click("닫기");
    await click("대화 목록");
    await wait("document.querySelector('.agent-pending[open]')?.innerText.includes('청년 지원')");
    await evaluate("Array.from(document.querySelectorAll('.agent-pending li button')).find(b=>b.innerText.includes('청년 지원')).click()");
    await wait("document.querySelector('input[aria-label=\"청년 지원 검토 선택\"]')?.checked");
    assert.equal(await evaluate("window.calls.filter(x=>x.body?.action==='resume').length"),1);
    await evaluate("window.allowSave=true");
    await click("관심 정책으로 저장");
    await wait("history.state.passNavigation.taskDetail.completed && document.body.innerText.includes('관심 정책을 저장했어요')");
    assert.equal(await evaluate("history.state.passNavigation.agentRequest.text"),undefined);
    assert.deepEqual(await evaluate("history.state.passNavigation.agentRequest.excluded_topics"),["대출"]);
    assert.equal(await evaluate("window.calls.find(x=>x.body?.policyTaskReceipts)?.body.regions['부산 수영구'].selectedId"),"test-home");
    await click("이사 여정");
    await click("대화 목록");
    await wait("document.querySelector('.agent-pending')?.innerText.includes('다른 매물 비교')");
    assert.equal(await evaluate("document.querySelector('.agent-pending').innerText.includes('청년 지원')"),false);
  });
});

test("같은 정책을 두 매물에서 각각 재개하고 매물별 월세로 예상액을 계산한다", {skip:!existsSync(chrome),timeout:60000}, async()=>{
  const entry=fixture.replace('title:"테스트 주거지"', 'title:"세원빌딩"')
    .replace("homes:[home]", 'homes:[home,{...home,id:"other-home",title:"정광",rent:12}]');
  const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    format:"iife",define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":"empty"}});
  await withBrowser(bundle,async({evaluate,wait,click})=>{
    await wait("document.querySelector('.agent-request input')");
    await evaluate(`window.testResponse=(path)=>{
      const body=window.calls.at(-1).body;
      const title='청년전용 보증부 월세대출';
      const tasks=[{id:'task-a',homeId:'test-home'},{id:'task-b',homeId:'other-home'}]
        .map(t=>({...t,kind:'policy',label:title,region:'부산 수영구'}));
      if(path.endsWith('/journey/memory') && body.action==='list') return Response.json({pending:tasks});
      if(path.endsWith('/journey/memory') && body.action==='resume') {
        const {homeId}=tasks.find(t=>t.id===body.taskId);
        return Response.json({point:{kind:'policy',view:6,homeId,area:{city:'부산',name:'수영구'},
          policies:{p:title},labels:[title],started:true}});
      }
      if(path.endsWith('/selected-home')) return Response.json({
        selected_property:{id:body.selectedId,deposit_won:10000000,monthly_rent_won:body.selectedId==='other-home'?120000:500000},
        policies:[{id:'p',title,eligibility:'needs_check',stacking:'unknown',evidence:[],checks:[]},
          {id:'cash',title:'월세 직접 지원',eligibility:'needs_check',monthly_support_won:200000,support_months:12,
          one_time_support_won:0,stacking:'unknown',evidence:[{url:'https://example.com'}],checks:[]}]});
    }`);
    for (const [task,home,title,savings] of [
      ["task-b","other-home","정광","120,000원"],["task-a","test-home","세원빌딩","200,000원"]]) {
      await click("대화 목록");
      await wait("document.querySelector('.agent-pending').innerText.includes('정광 · 청년전용 보증부 월세대출') && document.querySelector('.agent-pending').innerText.includes('세원빌딩 · 청년전용 보증부 월세대출')");
      await evaluate(`Array.from(document.querySelectorAll('.agent-pending li button')).find(b=>b.innerText.includes('${title} · 청년전용')).click()`);
      await wait("document.querySelector('input[aria-label=\"청년전용 보증부 월세대출 검토 선택\"]')?.checked");
      assert.equal(await evaluate("window.calls.findLast(c=>c.body?.action==='resume').body.taskId"),task);
      assert.equal(await evaluate("window.calls.findLast(c=>c.path.endsWith('/selected-home')).body.selectedId"),home);
      assert.ok(await evaluate("!document.body.innerText.includes('대출 이자 가정 계산')"));
      assert.equal(await evaluate("document.querySelector('.jpa-policy-links a').textContent"), "월세 직접 지원");
      assert.equal(await evaluate("document.querySelector('.jpa-policy-links a').href"), "https://example.com/");
      await evaluate("document.querySelector('input[aria-label=\"청년전용 보증부 월세대출 검토 선택\"]').click()");
      await evaluate("document.querySelector('input[aria-label=\"월세 직접 지원 검토 선택\"]').click()");
      await wait("document.querySelector('.jpa-savings dd')?.textContent.includes('원')");
      assert.equal(await evaluate("document.querySelector('.jpa-savings dd').textContent"),savings);
      await click("이사 여정");
    }
  });
});

test("첫 요청을 계약서 검토에 전달하고 정책 호출 없이 종료·재개한다", {skip:!existsSync(chrome),timeout:60000}, async()=>{
  const bundle=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    format:"iife",define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":"empty"}});
  await withBrowser(bundle,async({evaluate,wait,click})=>{
    await wait('document.querySelector(".agent-request input")');
    await evaluate(`(()=>{const input=document.querySelector('[aria-label="마루에게 요청하기"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'보증금 빼고 계약서 특약만 검토해줘');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate('document.querySelector("button[aria-label=\'요청 보내기\']").click()');
    await wait("document.body.innerText.includes('어떤 일을 먼저')");
    await evaluate("Array.from(document.querySelectorAll('.agent-cards strong')).find(x=>x.textContent==='계약서 검토').closest('button').click()");
    await click("계약서 요약");
    await wait("document.querySelector('.agent-dialog[open] [data-part=summary]')?.innerText.includes('확인할 내용 0건') && window.calls.some(x=>x.path.includes('/analyze?'))");
    assert.ok(await evaluate("!document.querySelector('.doc-page .doc-summary,.doc-page .doc-analysis-fields')"));
    await evaluate("document.querySelector('.agent-dialog header button').click()");
    assert.equal(await evaluate("window.calls.find(x=>x.path.includes('/analyze?')).body.userRequest"),"보증금 빼고 계약서 특약만 검토해줘");
    assert.deepEqual(await evaluate("window.calls.find(x=>x.path.includes('/analyze?')).body.excludedTopics"),["보증금"]);
    assert.equal(await evaluate("history.state.passNavigation.documentPoint?.analysis"),true);
    assert.equal(await evaluate("document.querySelector('.doc-upload-target') === null"), true);
    assert.equal(await evaluate("history.state.passNavigation.documentPoint.fileId"),"test.pdf");
    await click("이사여정 마치고 마이페이지로");
    await wait("history.state.passNavigation.step==='mypage'");
    await wait("document.body.innerText.includes('계약서 분석 내역') && !document.querySelector('.doc-upload-zone')");
    await click("이사 여정");
    await click("이어서 진행하기");
    await wait("history.state.passNavigation.journeyView===3 && document.querySelector('.doc-upload-zone')");
    assert.equal(await evaluate("window.calls.some(x=>x.path.includes('/policies/selected-home')||x.path.endsWith('/journey')&&x.path.includes('/conversations/'))"),false);
    assert.equal(await evaluate("history.state.passNavigation.documentPoint?.analysis"),true);
    await wait("document.querySelector('.doc-file-list')?.innerText.includes('가상계약서')");
    assert.equal(await evaluate("window.calls.filter(x=>x.path.includes('/test.pdf/analysis')).length"),0);
    await click("마루와 대화");
    await wait("window.calls.some(x=>new URL(x.path,'http://test').searchParams.get('exclude')==='보증금' && x.path.includes('/test.pdf/analysis'))");
    await wait("document.querySelector('.agent-dialog[open]')?.innerText.includes('가상 분석 완료')");
    await evaluate("document.querySelector('.agent-dialog header button').click()");
    assert.equal(await evaluate("window.calls.filter(x=>x.path.includes('/analyze?')).length"),1);
    await click("이전 화면");
    await wait("history.state.passNavigation.step==='mypage'");
  });
});

test("비교 목록에 매물만 저장한 뒤 재개하고 지도 취소 후 진입 화면으로 돌아간다", {skip:!existsSync(chrome)}, async()=>{
  const entry=fixture.replace("journeyView:-1",'journeyView:2,agentRequest:{agent:"homes",text:"대출 빼고",excluded_topics:["대출"]}').replace("selectedId:home.id","selectedId:null");
  const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    format:"iife",define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":"empty"}});
  await withBrowser(bundle,async({click,wait,evaluate})=>{
    await click("이 매물 선택해 두기");
    await wait("window.calls.some(x=>x.body?.regions?.['부산 수영구']?.selectedId==='test-home')");
    await click("마이페이지로");
    await wait("document.body.innerText.includes('계약서 분석 내역') && !document.querySelector('.doc-upload-zone')");
    await click("이사 여정");
    await click("이어서 진행하기");
    await wait("document.body.innerText.includes('선택 저장됨')");
    await click("매물 검색 열기");
    await click("집 비교로 돌아가기");
    await wait("history.state.passNavigation.journeyView===2 && history.state.passNavigation.step==='moving-journey'");
    await click("이전 화면");
    await wait("history.state.passNavigation.step==='mypage'");
    assert.equal(await evaluate("window.calls.some(x=>x.path.includes('/policies/selected-home'))"),false);
    await click("이사 여정");
    await click("이어서 진행하기");
    await click("선택한 집의 정책 화면 열기");
    await click("이 집으로 받을 수 있는 정책 분석하기");
    await wait("window.calls.some(x=>x.path.includes('/policies/selected-home'))");
    assert.deepEqual(await evaluate("window.calls.find(x=>x.path.includes('/policies/selected-home')).body.excludedTopics"),["대출"]);
    await click("이전 화면");
    await click("마이페이지로");
    await click("주거지원 분석 이어가기");
    await click("이 집으로 받을 수 있는 정책 분석하기");
    await wait("window.calls.filter(x=>x.path.includes('/policies/selected-home')).length===2");
    assert.deepEqual(await evaluate("window.calls.filter(x=>x.path.includes('/policies/selected-home'))[1].body.excludedTopics"),["대출"]);
  });
});

test("늦은 요약 응답과 실패한 미리보기 후에도 마지막으로 열린 파일을 재개한다", {skip:!existsSync(chrome)}, async()=>{
  const entry = fixture.replace("journeyView:-1",'journeyView:3,agentRequest:{agent:"contract",document:"lease"}')
    .replace('createRoot(document', `window.testResponse=async(path,value)=>{
      if(path.endsWith("/contract-files")) value.push({...value[0],fileId:"second.pdf",originalName:"두번째.pdf"});
      if(path.includes("/analyze?")) await new Promise(resolve=>{window.releaseAnalysis=resolve});
      if(path.endsWith("/second.pdf")) return new Response(new Blob(["test"],{type:"application/pdf"}));
      if(path.endsWith("/test.pdf") && window.failFirst) return new Response("error",{status:503});
    };createRoot(document`);
  const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":"empty"}});
  await withBrowser(bundle,async({wait,click,evaluate})=>{
    await wait("document.querySelectorAll('.library-toggle').length === 2");
    await evaluate("document.querySelector('.library-toggle').click()");
    await click("계약서 요약");
    await wait("window.releaseAnalysis");
    await evaluate("document.querySelector('[aria-label=\"두번째.pdf 미리보기\"]').click()");
    await wait("history.state.passNavigation.documentPoint?.fileId==='second.pdf'");
    await evaluate("window.releaseAnalysis()");
    await wait("!document.querySelector('.doc-file-list button[disabled]')");
    await evaluate("window.failFirst=true;document.querySelector('[aria-label=\"가상계약서.pdf 미리보기\"]').click()");
    await wait("window.calls.some(x=>x.path.endsWith('/test.pdf')) && document.querySelector('iframe[title=\"두번째.pdf 원문\"]')");
    assert.equal(await evaluate("history.state.passNavigation.documentPoint.fileId"),"second.pdf");
    await click("이사여정 마치고 마이페이지로");
    await click("이사 여정");
    await click("이어서 진행하기");
    await wait("document.querySelector('.doc-file-list')?.innerText.includes('두번째.pdf')");
    assert.ok(await evaluate("!document.querySelector('.doc-original-pane iframe')"));
    await click("마루와 대화");
    await click("마지막 열람본 보기");
    await wait("document.querySelector('iframe[title=\"두번째.pdf 원문\"]')");
  });
});

test("매물을 선택하고 정책 화면을 열어도 분석 버튼을 누르기 전에는 요청하지 않는다", {skip:!existsSync(chrome)}, async()=>{
  const entry = `
    import React,{useState} from "react";
    import {createRoot} from "react-dom/client";
    import {CompareFooter} from "./src/features/journey/CompareHomeCard.jsx";
    import Policy from "./src/features/journey/JourneyPolicyAnalysis.jsx";
    Object.defineProperty(window,"sessionStorage",{value:{getItem:()=>null}});
    const home={id:"saved-home",title:"테스트 매물",sourceKind:"RENTAL_TRANSACTION",deposit:1000,rent:50};
    window.analyses=[];
    window.fetch=async(path,options)=>{
      window.analyses.push({path,body:JSON.parse(options.body)});
      return Response.json({selected_property:{id:home.id,deposit_won:10000000,monthly_rent_won:500000},policies:[]});
    };
    function Harness(){
      const [saved,save]=useState(false),[opened,open]=useState(false);
      return opened ? <Policy home={home} agentRequest={{text:"월세 지원 찾아줘",policy_topic:"월세"}}/> :
        <CompareFooter picked={home} saved={saved} onSave={()=>save(true)} confirmLabel="정책 화면 열기" onConfirm={()=>open(true)}/>;
    }
    createRoot(document.querySelector("#root")).render(<Harness/>);`;
  const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},loader:{".css":"empty"}});
  await withBrowser(bundle,async({evaluate,wait,click})=>{
    await click("이 매물 선택해 두기");
    await wait("document.body.innerText.includes('선택 저장됨')");
    await click("정책 화면 열기");
    await wait("document.body.innerText.includes('이 집으로 받을 수 있는 정책 분석하기')");
    assert.equal(await evaluate("window.analyses.length"),0);
    await click("이 집으로 받을 수 있는 정책 분석하기");
    await wait("window.analyses.length");
    assert.deepEqual(await evaluate("window.analyses"),[{path:"/api/my/maru/policies/selected-home",body:{
      selectedId:"saved-home",userRequest:"월세 지원 찾아줘",policyTopic:"월세"}}]);
  });
});

test("대화 목록은 묶음 수와 마지막 한국 시간을 표시하고 대표 작업으로 이어간다", {skip:!existsSync(chrome)}, async()=>{
  await reviewScreen(fixture, async ({evaluate,wait,click,cdp})=>{
    await wait("document.querySelector('.agent-pending-toggle')");
    await evaluate(`window.testResponse=path=>{
      if(!path.endsWith('/journey/memory')) return;
      const cmd=window.calls.at(-1).body;
      if(cmd.action==='list') return Response.json({pending:[
        {id:'latest',kind:'policy',label:'테스트 주거지',homeId:'test-home',count:12,updatedAt:'2027-01-02T15:04:21.123456+00:00'},
        {id:'legacy',kind:'homes',label:'긴 검색 조건과 여러 지역의 이름이 있는 이전 대화',count:1,updatedAt:null}
      ]});
      if(cmd.action==='resume') return Response.json({point:{kind:'policy',label:'테스트 주거지',view:6,homeId:'test-home'}});
    }`);
    await click("대화 목록");
    await wait("document.querySelector('.agent-pending time')");
    assert.equal(await evaluate("document.querySelector('.agent-pending header span').textContent"), "2");
    assert.match(await evaluate("document.querySelector('.agent-pending li').innerText"),/정책 검토 · 대화 12개/);
    assert.match(await evaluate("document.querySelector('.agent-pending time').textContent"),/2027.*01.*03.*00:04/);
    assert.match(await evaluate("document.querySelector('.agent-pending li:last-child').innerText"),/시간 기록 없음/);
    for (const width of [1280,320]) {
      await cdp.call("Emulation.setDeviceMetricsOverride",{width,height:750,deviceScaleFactor:1,mobile:false});
      assert.ok(await evaluate("Array.from(document.querySelectorAll('.agent-pending,.agent-pending li button,.agent-pending-meta')).every(e=>e.scrollWidth<=e.clientWidth+1)"));
    }
    await evaluate("document.querySelector('.agent-pending li button').click()");
    await wait("document.body.innerText.includes('이 집으로 받을 수 있는 정책 분석하기')");
    assert.deepEqual(await evaluate("window.calls.filter(x=>x.body?.action==='resume').map(x=>x.body.taskId)"),["latest"]);
  }, true);
});
