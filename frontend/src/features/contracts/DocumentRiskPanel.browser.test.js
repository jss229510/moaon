import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { build } from "esbuild";
import { chrome, withBrowser } from "../maru/testBrowser.js";

test("저장 서류 없음·한 건·여러 건과 분석 요청 및 결과의 파일 격리", {
  skip: !existsSync(chrome), timeout: 30000,
}, async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import DocumentRiskPanel from "./src/features/contracts/DocumentRiskPanel.jsx";
      Object.defineProperty(window, "sessionStorage", { value: { getItem: () => null } });
      if (!crypto.randomUUID) crypto.randomUUID = () => "test-request";
      const file = {fileId:"one.pdf",originalName:"one.pdf",verification:{confirmed:true},
        progress:{stage:"PRE_CONTRACT",itemId:"registry",documentTypeCode:"REAL_ESTATE_REGISTER",
          ocrStatus:"COMPLETED",classificationStatus:"COMPLETED",detailedAnalysisAllowed:true}};
      const files = [file, {...file, fileId:"two.pdf", originalName:"two.pdf"},
        {...file, fileId:"draft.pdf", originalName:"초안_draft.pdf", verification:{confirmed:false}},
        {...file, fileId:"wrong.pdf", originalName:"wrong.pdf",progress:{...file.progress,itemId:"building"}},
        {...file, fileId:"income.pdf",originalName:"일반.pdf",createdAt:"2027-01-02T13:05:00Z",progress:{documentTypeCode:"INCOME_CERTIFICATE"}},
        {...file, fileId:"last.pdf",originalName:"last.pdf"}];
      const root = createRoot(document.getElementById("root"));
      window.renderPanel = n => root.render(<DocumentRiskPanel key={n} files={files.slice(0,n)}
        stage={0} onRegister={id=>window.target=id} onView={f=>window.view=f.fileId}/>);
      window.restore = () => root.render(<DocumentRiskPanel key="restored" stage={1} files={[{
        ...file, risk:{full:true,partial:true},progress:{...file.progress,stage:"CONTRACT",itemId:"2",
          documentTypeCode:"LEASE_CONTRACT",analysisStatus:"COMPLETED"}}]}/>);
      window.calls = [];
      window.fetch = async (url,options) => {
        window.calls.push({url,method:options.method,body:options.body});
        if(url.includes("/analysis?source=partial"))return Response.json({summary:"요청한 수리만",partial:true});
        if(url.includes("/analysis?source=risk"))return Response.json({
          summary:"전체 검토",documentTypeCode:"LEASE_CONTRACT",monthlyRent:"550,000원",maintenanceFee:"100,000원",
          monthlyTotal:"650,000원",warnings:[{message:"수리비",evidence:"수리비 전액 부담",suggestion:"범위를 명시해 주세요."}]});
        const base = {document_id:"two.pdf",job_id:"test-job"};
        if (options.method==="POST") return Response.json({...base,request_id:url.split("/").at(-1),status:"PROCESSING"});
        return Response.json({...base,status:"COMPLETED",result:{summary:"검토 결과",warnings:["주의 신호"],checks:["말소 확인"]}});
      };
      window.renderPanel(0);
    ` },
    write: false, bundle: true, format: "iife", loader: {".css":"empty"},
    define: { "process.env.NODE_ENV": '"test"', "import.meta.env": "{}" },
  });
  await withBrowser(bundle, async ({ wait, click, evaluate }) => {
    await click("등기부등본 등록");
    assert.equal(await evaluate("window.target"),"registry");
    await evaluate("window.renderPanel(1)");
    await click("미리보기");
    assert.equal(await evaluate("window.view"), "one.pdf");
    await evaluate("window.renderPanel(4)");
    await wait("document.querySelectorAll('.library-row').length === 4");
    const search = async text => evaluate(`(()=>{
      const input = document.querySelector('[aria-label="내 서류 검색"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(text)});
      input.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    await search("draft");
    await wait("document.querySelectorAll('.library-row').length===1 && !document.querySelector('.risk-run')");
    await search("wrong");
    await wait("document.body.innerText.includes('wrong.pdf') && !document.querySelector('.risk-run')");
    await search("TWO");
    await wait("document.querySelectorAll('.library-row').length===1 && document.body.innerText.includes('two.pdf')");
    await click("미리보기");
    assert.equal(await evaluate("window.view"), "two.pdf");
    assert.equal(await evaluate("window.calls.length"),0);
    await click("위험 분석 시작");
    await wait("document.body.innerText.includes('분석 중')");
    await wait("document.body.innerText.includes('말소 확인')");
    assert.deepEqual(await evaluate("window.calls.map(c=>c.method)"),["POST","GET"]);
    assert.ok(await evaluate("window.calls.every(c=>c.url.includes('/two.pdf/risk-jobs/') && !c.body)"));
    await search("");
    await evaluate("const s=document.querySelector('select');s.value='building';s.dispatchEvent(new Event('change',{bubbles:true}))");
    await wait("!document.body.innerText.includes('말소 확인') && document.body.innerText.includes('조건에 맞는 서류가 없어요')");
    await click("건축물대장 등록");
    assert.equal(await evaluate("window.target"),"building");
    await evaluate("window.renderPanel(6)");
    await click("다음");
    await wait("document.querySelector('.library-file')?.innerText.includes('last.pdf')");
    await search("소득 증빙");
    await wait("document.querySelector('.library-file')?.innerText.includes('일반.pdf')");
    assert.equal(await evaluate("document.querySelectorAll('.risk-run').length"),0);
    await search("2027-01-02");
    await click("미리보기");
    assert.equal(await evaluate("window.view"),"income.pdf");
    await evaluate("window.restore()");
    await click("저장된 전체 분석 보기");
    await wait("document.body.innerText.includes('650,000원') && document.body.innerText.includes('범위를 명시')");
    await click("저장된 부분 분석 보기");
    await wait("document.body.innerText.includes('요청한 수리만') && !document.body.innerText.includes('650,000원')");
    assert.equal(await evaluate("window.calls.filter(c=>c.method==='POST').length"),1);
  });
});
