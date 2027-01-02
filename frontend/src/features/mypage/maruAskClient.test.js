import test from "node:test";
import assert from "node:assert/strict";
import { askMaru, formatWait, isSameSchedule, loadMaruUsage, looksLikeMoveDay, maruAskErrorMessage, toScheduleEntry } from "./maruAskClient.js";

const usage = { limit: 10, remaining: 9, resetInSeconds: 3600 };
const raw = { title: "이삿짐 견적", date: "2027-01-15", end_date: null, time: "14:00", end_time: null, memo: null };

test("마루가 뽑은 일정을 캘린더 일정 모양으로 바꾼다", () => {
  assert.deepEqual(toScheduleEntry(raw, "s1"), {
    id: "s1", date: "2027-01-15", endDate: "", time: "14:00", endTime: "", title: "이삿짐 견적", memo: "", color: "charcoal",
  });
  assert.equal(toScheduleEntry({ ...raw, kind: "move" }, "s1").kind, undefined);
  assert.equal(toScheduleEntry({ ...raw, end_date: "2027-01-17" }, "s1").endDate, "2027-01-17");
  assert.equal(toScheduleEntry({ ...raw, time: "9시", end_time: "10:00" }, "s1").endTime, "");
});

test("날짜나 제목이 잘못된 일정은 만들지 않는다", () => {
  for (const bad of [{ date: "2027-02-30" }, { date: "내일" }, { date: null }, { title: " " }]) {
    assert.equal(toScheduleEntry({ ...raw, ...bad }, "s1"), null);
  }
  assert.equal(toScheduleEntry(null, "s1"), null);
});

test("같은 일정과 입주일로 보이는 일정을 알아본다", () => {
  const entry = toScheduleEntry(raw, "a");
  assert.ok(isSameSchedule(entry, { ...entry, id: "b", memo: "다른 메모" }));
  assert.ok(!isSameSchedule(entry, { ...entry, time: "" }));
  for (const title of ["입주", "이사", "이사 당일", "이삿날"]) assert.ok(looksLikeMoveDay({ title }), title);
  for (const title of ["이삿짐 견적", "이사 업체 상담"]) assert.ok(!looksLikeMoveDay({ title }), title);
});

test("최근 대화 6개만 보내고 답변을 검사한다", async () => {
  let sent;
  const answer = { reply: " 확인해 주세요. ", schedules: [raw, { ...raw, date: "x" }], link: "unknown" };
  const history = Array.from({ length: 9 }, (_, i) => ({ role: "user", text: String(i).repeat(700), schedules: [] }));
  const result = await askMaru({ message: " 15일 견적 ", history, newId: () => "n1" }, async (url, options) => {
    sent = { url, body: JSON.parse(options.body) };
    return { answer, usage };
  });
  assert.equal(sent.url, "/api/my/maru/assistant");
  assert.equal(sent.body.message, "15일 견적");
  assert.equal(sent.body.history.length, 6);
  assert.deepEqual(Object.keys(sent.body.history[0]), ["role", "text"]);
  assert.equal(sent.body.history[0].text.length, 600);
  assert.equal(result.reply, "확인해 주세요.");
  assert.equal(result.schedules.length, 1);
  assert.equal(result.link, null);
  assert.deepEqual(result.usage, usage);
  await assert.rejects(askMaru({ message: "a", newId: () => "n" }, async () => ({ answer: { reply: "" }, usage })));
});

test("정책 추천은 안전한 링크만 남기고 내 정보는 다시 보내지 않는다", async () => {
  const policies = { status: "ok", basis: ["서울 마포구 (선택한 집)"], missing: ["생년월일"], topic_matched: true, items: [
    { id: "youth-1", title: "청년 월세 지원", url: "https://www.youthcenter.go.kr/", checks: ["만 19~34세"] },
    { id: "youth-2", title: "월세 대출", url: "javascript:alert(1)", checks: null }, { id: 3, title: "잘못된 값" }] };
  const answer = { reply: "골랐어요.", schedules: [], link: "policy", policies };
  const result = await askMaru({ message: "추천", newId: () => "n" }, async () => ({ answer, usage }));
  assert.deepEqual(result.policies.items.map(({ id, url }) => [id, url]), [["youth-1", "https://www.youthcenter.go.kr/"], ["youth-2", ""]]);
  assert.deepEqual(result.policies.basis, ["서울 마포구 (선택한 집)"]);
  let sent;
  await askMaru({ message: "또", history: [{ role: "maru", text: result.reply, policies: result.policies }], newId: () => "n" }, async (_, options) => {
    sent = options.body;
    return { answer: { ...answer, policies: null }, usage };
  });
  assert.ok(!sent.includes("마포구"));
});

test("남은 횟수와 오류 안내", async () => {
  assert.deepEqual(await loadMaruUsage(undefined, async () => usage), usage);
  await assert.rejects(loadMaruUsage(undefined, async () => ({})));
  assert.equal(formatWait(61), "약 2분 뒤");
  assert.match(maruAskErrorMessage({ status: 429, code: "ASSISTANT_LIMIT" }), /모두 사용/);
  assert.match(maruAskErrorMessage({ status: 401 }), /로그인/);
});
