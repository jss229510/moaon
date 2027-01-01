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
        {...file, fileId:"draft.pdf", verification:{confirmed:false}},
        {...file, fileId:"wrong.pdf",progress:{...file.progress,itemId:"building"}}];
      const root = createRoot(document.getElementById("root"));
      window.renderPanel = n => root.render(<DocumentRiskPanel key={n} files={files.slice(0,n)}
        stage={0} onRegister={id=>window.target=id} onView={f=>window.view=f.fileId}/>);
      window.calls = [];
      window.fetch = async (url,options) => {
        window.calls.push({url,method:options.method,body:options.body});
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
    await click("열람본 보기");
    assert.equal(await evaluate("window.view"), "one.pdf");
    await evaluate("window.renderPanel(4)");
    await wait("document.querySelector('select')?.options.length === 3");
    assert.equal(await evaluate("document.querySelector('select').value"), "");
    assert.equal(await evaluate("window.calls.length"),0);
    await evaluate("const s=document.querySelector('select');s.value='two.pdf';s.dispatchEvent(new Event('change',{bubbles:true}))");
    await click("위험 분석 시작");
    await wait("document.body.innerText.includes('분석 중')");
    await wait("document.body.innerText.includes('말소 확인')");
    assert.deepEqual(await evaluate("window.calls.map(c=>c.method)"),["POST","GET"]);
    assert.ok(await evaluate("window.calls.every(c=>c.url.includes('/two.pdf/risk-jobs/') && !c.body)"));
    await click("건축물대장");
    await wait("!document.body.innerText.includes('말소 확인')");
  });
});
