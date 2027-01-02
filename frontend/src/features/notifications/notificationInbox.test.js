import assert from "node:assert/strict";
import test from "node:test";
import { affectsNotifications, countUnread, markItemsRead, notificationTarget, readNotifications } from "./notificationInbox.js";

const item = (id, changes = {}) => ({ id, type: "schedule", title: "견적", message: "내일이에요", policyId: null, read: false, ...changes });

test("서버 응답에서 보여줄 수 있는 알림만 남긴다", () => {
  const items = readNotifications({ items: [item("a"), item("b", { type: "market" }), item(""), null, { id: "c", type: "document" }] });
  assert.deepEqual(items, [item("a")]);
  assert.throws(() => readNotifications(null));
  assert.throws(() => readNotifications({ items: {} }));
});

test("읽음 처리는 고른 알림만 바꾸고 안 읽은 개수에 반영된다", () => {
  const items = [item("a"), item("b"), item("c", { read: true })];
  assert.equal(countUnread(items), 2);
  const next = markItemsRead(items, ["a", "missing"]);
  assert.deepEqual(next.map(({ read }) => read), [true, false, true]);
  assert.equal(countUnread(next), 1);
});

test("알림 종류마다 관련 화면으로 이동한다", () => {
  assert.deepEqual(notificationTarget(item("a", { type: "policy", policyId: "youth-1" })), ["support", { policyId: "youth-1" }]);
  assert.deepEqual(notificationTarget(item("a", { type: "document" })), ["documents", {}]);
  assert.deepEqual(notificationTarget(item("a")), ["mypage", { section: "maru" }]);
});

test("알림 내용에 영향을 주는 상태를 저장할 때만 다시 불러온다", () => {
  assert.ok(["journey", "savedPolicies", "notifications", "documents"].every(affectsNotifications));
  assert.ok(!affectsNotifications("recentRegions"));
});
