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
window.fetch=async(url,options={})=>{
  const path=String(url), body=options.body && JSON.parse(options.body);
  window.calls.push({path,body});
  let value={};
  if(path.endsWith("/journey/route")) value=route;
  if(path.endsWith("/state/journey")) value={area:{city:"부산",name:"수영구"},dates:{},regions:{"부산 수영구":{homes:[home],selectedId:home.id,progress:{}}}};
  if(path.endsWith("/contract-files")) value=[{fileId,originalName:"가상계약서.pdf",sizeBytes:1000,progress:{itemId:"2",stage:"CONTRACT",classificationStatus:"COMPLETED",ocrStatus:"COMPLETED",documentTypeCode:"LEASE_CONTRACT",detailedAnalysisAllowed:true}}];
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
