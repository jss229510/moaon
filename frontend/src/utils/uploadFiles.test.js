// 업로드 파일 동작을 검증합니다.
import assert from "node:assert/strict";
import test from "node:test";
import { UPLOAD_MAX_BYTES, splitUploads, uploadKind } from "./uploadFiles.js";

test("PNG·JPG·PDF·DOCX·HWP만 허용한다", () => {
  assert.equal(uploadKind("계약서.PNG"), "image");
  assert.equal(uploadKind("a.jpeg"), "image");
  assert.equal(uploadKind("a.jpg"), "image");
  assert.equal(uploadKind("a.pdf"), "pdf");
  assert.equal(uploadKind("a.docx"), "document");
  assert.equal(uploadKind("a.HWP"), "document");
  for (const name of ["a.doc", "a.hwpx", "a.gif", "a.zip", "a.pdf.exe", "docx", ""]) assert.equal(uploadKind(name), null, name);
});

test("형식과 용량을 나눠 센다", () => {
  const file = (name, size = 10) => ({ name, size });
  const result = splitUploads([file("a.pdf"), file("b.hwp"), file("c.gif"), file("d.png", 0), file("e.docx", UPLOAD_MAX_BYTES + 1)]);
  assert.deepEqual(result.accepted.map((item) => item.name), ["a.pdf", "b.hwp"]);
  assert.equal(result.wrongType, 1);
  assert.equal(result.wrongSize, 2);
});
