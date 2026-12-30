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

async function reviewScreen(entry, check) {
  const bundle = await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:"jsx"},bundle:true,write:false,
    format:"iife",define:{"process.env.NODE_ENV":'"test"',"import.meta.env":"{}"},
    loader:{".mp4":"empty",".png":"dataurl",".jpg":"dataurl",".webp":"dataurl",".svg":"dataurl",".css":"empty"}});
  await withBrowser(bundle, check);
}

async function typeValue(evaluate, label, value) {
  await evaluate(`(()=>{const input=document.querySelector('input[aria-label="'+${JSON.stringify(label)}+'"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});
    input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}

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
      assert.ok(await evaluate("document.body.innerText.includes('대출 이자 가정 계산')"));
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
    await wait("document.querySelector('.doc-review-results').innerText.includes('확인할 내용 0건') && window.calls.some(x=>x.path.includes('/analyze?'))");
    assert.equal(await evaluate("window.calls.find(x=>x.path.includes('/analyze?')).body.userRequest"),"보증금 빼고 계약서 특약만 검토해줘");
    assert.deepEqual(await evaluate("window.calls.find(x=>x.path.includes('/analyze?')).body.excludedTopics"),["보증금"]);
    assert.equal(await evaluate("history.state.passNavigation.documentPoint?.analysis"),true);
    await evaluate("(()=>{const s=document.querySelector('.doc-upload-target');s.value='';s.dispatchEvent(new Event('change',{bubbles:true}));})()");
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
    await wait("window.calls.some(x=>new URL(x.path,'http://test').searchParams.get('exclude')==='보증금' && x.path.includes('/test.pdf/analysis'))");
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
