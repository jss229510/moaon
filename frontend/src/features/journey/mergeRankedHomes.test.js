import test from "node:test";
import assert from "node:assert/strict";
import { mergeRankedHomes } from "./mergeRankedHomes.js";

test("다시 담을 때 기존 수정값, 선택, 진행 상태를 보존한다", () => {
  const group = { selectedId: "a", progress: { a: ["checked"] }, homes: [{ id: "a", rent: 55, question: "확인" }] };
  const result = mergeRankedHomes(group, [{ id: "a", rent: 40 }, { id: "b", rent: 30 }], 3);
  assert.equal(result.group.selectedId, "a");
  assert.deepEqual(result.group.progress, group.progress);
  assert.deepEqual(result.group.homes, [{ id: "a", rent: 55, question: "확인" }, { id: "b", rent: 30 }]);
});

test("기존 목록이 가득 차면 새 매물을 생략하고 생략 수를 알린다", () => {
  const group = { selectedId: "a", homes: [{ id: "a" }, { id: "b" }, { id: "c" }] };
  const result = mergeRankedHomes(group, [{ id: "d" }], 3);
  assert.equal(result.skipped, 1);
  assert.deepEqual(result.group.homes, group.homes);
  assert.equal(result.group.selectedId, "a");
});
