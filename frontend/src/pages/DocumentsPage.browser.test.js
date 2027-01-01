import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { build } from "esbuild";
import { chrome, withBrowser } from "../features/maru/testBrowser.js";

test("서류 화면에서 서류 삭제 후 직접 체크를 복원하고 저장 실패와 재조회에 대응한다",
  { skip: !existsSync(chrome), timeout: 30000 }, async () => {
    const bundle = await build({
      stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import DocumentsPage from "./src/pages/DocumentsPage.jsx";
        import { stages } from "./src/pages/documentStages.js";
        Object.defineProperty(window, "sessionStorage", { value: { getItem: () => null } });
        window.confirm = () => true;
        const file = { fileId: "ledger.pdf", originalName: "ledger.pdf", size: 1024,
          progress: { itemId: "building", documentTypeCode: "BUILDING_REGISTER",
            ocrStatus: "COMPLETED", classificationStatus: "COMPLETED" } };
        let files = [file];
        let saved = { _fileTypes: { "ledger.pdf": "building" }, _checks: { building: true } };
        window.fetch = async (path, options = {}) => {
          if (path.endsWith("/contract-files")) return Response.json(files);
          if (path.endsWith("/checklist")) return Response.json([
            { itemId: "building", targets: { building: ["BUILDING_REGISTER"] }, fields: [] }
          ]);
          if (path.endsWith("/state/documents")) {
            if (options.method === "PUT") {
              if (window.rejectSave) return new Response("", { status: 503 });
              saved = JSON.parse(options.body);
            }
            return Response.json(saved);
          }
          if (path.endsWith("/ledger.pdf") && options.method === "DELETE") {
            files = [];
            delete saved._fileTypes[file.fileId];
            return new Response(null, { status: 204 });
          }
          if (path.endsWith("/checklist-status")) {
            if (window.rejectStatus) return new Response("", { status: 503 });
            const items = Object.fromEntries(stages.flatMap(s => s.items.map(([id]) => [id, "EMPTY"])));
            items.building = files.length ? "VERIFIED" : saved._checks.building ? "MANUAL" : "EMPTY";
            return Response.json({ items, taxParts: { nationalTax: "EMPTY", localTax: "EMPTY" } });
          }
          throw new Error(path);
        };
        const root = createRoot(document.getElementById("root"));
        let key = 0;
        window.reopen = () => root.render(<DocumentsPage key={++key} embedded />);
        window.reopen();
      ` },
      write: false, bundle: true, format: "iife", outdir: "dist",
      define: { "process.env.NODE_ENV": '"test"', "import.meta.env": "{}" },
    });
    const js = bundle.outputFiles.find(file => file.path.endsWith(".js"));
    const css = bundle.outputFiles.find(file => file.path.endsWith(".css")).text;
    await withBrowser({ outputFiles: [js] }, async ({ wait, click, evaluate, cdp }) => {
      const row = "document.querySelectorAll('.doc-check-items li')[1]?.querySelector('.doc-check-row')";
      const input = row + "?.querySelector('input')";
      const status = row + "?.dataset.status";
      await wait(status + " === 'VERIFIED'");
      assert.ok(await evaluate(input + ".disabled"));
      await click("삭제");
      await wait(status + " === 'MANUAL' && !" + input + ".disabled");
      await evaluate("window.rejectSave=true;" + input + ".click()");
      await wait("document.querySelector('.doc-error')");
      assert.ok(await evaluate(input + ".checked"));
      await evaluate("window.rejectSave=false;" + input + ".click()");
      await wait(status + " === 'EMPTY' && !" + input + ".disabled");
      await evaluate(input + ".click()");
      await wait(status + " === 'MANUAL' && !" + input + ".disabled");
      await evaluate("window.rejectStatus=true;window.reopen()");
      await wait("document.querySelector('.doc-stages [role=alert]')");
      await evaluate("window.rejectStatus=false");
      await click("다시 조회");
      await wait(status + " === 'MANUAL'");
      assert.ok(await evaluate("document.querySelector('.doc-total').textContent.includes('1 / 20')"));
      for (const width of [1280, 390]) {
        await cdp.call("Emulation.setDeviceMetricsOverride", { width, height: 850, deviceScaleFactor: 1, mobile: false });
        assert.ok(await evaluate("Array.from(document.querySelectorAll('.doc-steps,.doc-check-row')).every(el=>el.scrollWidth<=el.clientWidth+1)"));
      }
    }, "*{box-sizing:border-box}" + css);
  });
