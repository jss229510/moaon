import test from "node:test";
import assert from "node:assert/strict";
import { askPolicyQuestion, policyNoticeId, policyRagErrorMessage } from "./policyRagClient.js";

const answer = {
  status: "ok", pan_id: "123", preview: false,
  sources: [{ id: 1, type: "documents", page: 2, quote: "가상 원문 근거" }],
  claims: [{ source_id: 1, sentence: "가상 답변" }], missing_fields: [], message: "원문 확인",
};
const input = { policyId: "lh-123", question: "  대학생 서류는?  " };

test("sends only notice and trimmed question with cancellation signal", async () => {
  const calls = [], signal = new AbortController().signal;
  const result = await askPolicyQuestion({ ...input, signal }, async (path, options) => {
    calls.push({ path, options });
    return answer;
  });
  assert.equal(result, answer);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/my/maru/policies/questions");
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.signal, signal);
  assert.deepEqual(JSON.parse(calls[0].options.body), { panId: "123", question: "대학생 서류는?" });
});

test("only canonical LH policy ids enable document questions", () => {
  assert.equal(policyNoticeId("lh-123"), "123");
  for (const id of ["youth-123", "lh-../123", "lh-１２３", "preview-rent", null]) {
    assert.equal(policyNoticeId(id), null);
  }
});

test("rejects invalid inputs before any HTTP request", async () => {
  let calls = 0;
  const request = async () => { calls++; return answer; };
  for (const bad of [{ policyId: "youth-123" }, { question: " " }, { question: "x".repeat(501) }]) {
    await assert.rejects(() => askPolicyQuestion({ ...input, ...bad }, request));
  }
  assert.equal(calls, 0);
});

for (const [status, missing_fields] of [["empty", []], ["needs_input", ["applicant_group"]]]) {
  test(`preserves ${status} without claiming success`, async () => {
    const result = await askPolicyQuestion(input, async () => ({ ...answer, status, claims: [], missing_fields }));
    assert.equal(result.status, status);
    assert.deepEqual(result.claims, []);
  });
}

for (const [name, change] of [
  ["different notice", { pan_id: "999" }],
  ["missing evidence", { claims: [{ source_id: 99, sentence: "unsupported" }] }],
  ["duplicate evidence", { sources: [...answer.sources, ...answer.sources] }],
  ["empty success", { claims: [] }],
  ["invalid page", { sources: [{ ...answer.sources[0], page: 0 }] }],
  ["missing source text", { sources: [{ ...answer.sources[0], quote: "" }] }],
  ["preview as answer", { preview: true }],
]) {
  test(`rejects ${name}`, async () => {
    await assert.rejects(() => askPolicyQuestion(input, async () => ({ ...answer, ...change })));
  });
}

test("does not automatically retry transport failures", async () => {
  let calls = 0;
  await assert.rejects(() => askPolicyQuestion(input, async () => { calls++; throw new Error("offline"); }));
  assert.equal(calls, 1);
});

test("maps errors without displaying internal details", () => {
  for (const error of [{ status: 401 }, { status: 429 }, { status: 504 },
    { code: "SERVICE_NOT_CONFIGURED" }, { code: "AGENT_UNAVAILABLE" },
    { code: "USER_BUSY" }, { name: "AbortError" }, { message: "private-secret" }]) {
    const message = policyRagErrorMessage(error);
    assert.ok(message.length > 0);
    assert.ok(!message.includes("private-secret"));
  }
});
