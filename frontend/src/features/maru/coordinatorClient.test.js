import test from "node:test";
import assert from "node:assert/strict";
import { createCoordinatorSession, commuteCandidateRows, workplaceSelectionFromCity } from "./coordinatorClient.js";

const city = { workplaceName: "선택 근무지 A", work: [35.17, 129.13], searchAreaCode: "ALL" };
const nextCity = { workplaceName: "선택 근무지 B", work: [37.51, 127.06], searchAreaCode: "11" };
const payload = { stage: "COMMUTE", candidates: [{ regionCode: "26110", name: "부산 테스트동", latitude: 35.16,
  longitude: 129.12, status: "MATCHED", commute: { minutes: 25, lookupStatus: "AVAILABLE", source: "ROUTE_API" } }] };
const makeUuid = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

function fixture(intercept = () => {}) {
  const calls = [], conversations = new Map(), receipts = new Map();
  let counter = 0, ids = 100;
  const request = async (path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    const call = { path, options, body };
    calls.push(call);
    const intercepted = await intercept(call);
    if (intercepted !== undefined) return intercepted;
    if (path === "/api/my/maru/conversations") {
      const id = makeUuid(++counter);
      conversations.set(id, 0);
      return { conversation_id: id, revision: 0 };
    }
    const id = path.split("/")[5];
    if (!path.endsWith("/turns")) return { conversation_id: id, revision: conversations.get(id),
      conditions: { transport_mode: "BUS_ONLY", max_commute_minutes: 30 } };
    if (receipts.has(body.requestId)) return receipts.get(body.requestId);
    assert.equal(body.expectedRevision, conversations.get(id));
    const revision = conversations.get(id) + 1;
    conversations.set(id, revision);
    const reply = { conversation_id: id, request_id: body.requestId, revision,
      condition_version: 1, intent: "neighborhood", status: "ok", message: "1차 후보", data: payload, missing_fields: [] };
    receipts.set(body.requestId, reply);
    return reply;
  };
  return { session: createCoordinatorSession({ request, createId: () => makeUuid(++ids) }), calls, conversations };
}

test("uses the creation revision and keeps the exact workplace for follow-up answers", async () => {
  const { session, calls } = fixture();
  session.selectWorkplace(city);
  const first = await session.send("동네 추천");
  const second = await session.send("버스로 통근 30분");
  const turns = calls.filter(call => call.path.endsWith("/turns"));
  assert.equal(turns.length, 2);
  assert.deepEqual(turns.map(call => call.body.expectedRevision), [0, 1]);
  assert.deepEqual(turns[0].body.workplaceSelection, workplaceSelectionFromCity(city));
  assert.deepEqual(turns[1].body.workplaceSelection, turns[0].body.workplaceSelection);
  assert.equal(first.rows[0].commute, 25);
  assert.equal(second.conditions.transport_mode, "BUS_ONLY");
  assert.equal(calls.filter(call => call.path === "/api/my/maru/conversations").length, 1);
  assert.ok(calls.every(call => call.path.startsWith("/api/my/maru/")));
});

test("new workplace aborts old scope and ignores an old response even if transport ignores abort", async () => {
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const { session, calls } = fixture(call => {
    if (call.body?.workplaceSelection?.workplaceName === city.workplaceName) {
      entered();
      return new Promise(resolve => { release = resolve; });
    }
  });
  session.selectWorkplace(city);
  const old = session.send("동네 추천").catch(error => error);
  await started;
  const oldTurn = calls.at(-1);
  session.selectWorkplace(nextCity);
  assert.equal(oldTurn.options.signal.aborted, true);
  const current = await session.send("동네 추천");
  release({});
  assert.equal((await old).name, "AbortError");
  assert.equal(current.reply.status, "ok");
  assert.deepEqual(calls.filter(call => call.path.endsWith("/turns")).at(-1).body.workplaceSelection,
    workplaceSelectionFromCity(nextCity));
  assert.equal(calls.filter(call => call.path === "/api/my/maru/conversations").length, 2);
});

test("switching back to a workplace resumes its conversation at the latest revision", async () => {
  const { session, calls } = fixture();
  session.selectWorkplace(city);
  await session.send("첫 요청");
  session.selectWorkplace(nextCity);
  await session.send("다른 근무지 요청");
  session.selectWorkplace(city);
  await session.send("다시 요청");
  const turns = calls.filter(call => call.path.endsWith("/turns"));
  assert.equal(calls.filter(call => call.path === "/api/my/maru/conversations").length, 2);
  assert.equal(turns[2].path, turns[0].path);
  assert.equal(turns[2].body.expectedRevision, 1);
  assert.deepEqual(turns[2].body.workplaceSelection, workplaceSelectionFromCity(city));
});

test("failed turn transmission retries the same request ID and original body", async () => {
  let fail = true;
  const { session, calls } = fixture(call => {
    if (call.path.endsWith("/turns") && fail) { fail = false; throw new Error("network"); }
  });
  session.selectWorkplace(city);
  await assert.rejects(session.send("동네 추천"));
  await session.send("동네 추천");
  const turns = calls.filter(call => call.path.endsWith("/turns"));
  assert.deepEqual(turns[0].body, turns[1].body);
});

test("failed restore after successful turn retries GET only instead of duplicating commute lookup", async () => {
  let postSeen = false, fail = true;
  const { session, calls } = fixture(call => {
    if (call.path.endsWith("/turns")) postSeen = true;
    else if (call.path !== "/api/my/maru/conversations" && postSeen && fail) {
      fail = false;
      throw new Error("restore unavailable");
    }
  });
  session.selectWorkplace(city);
  await assert.rejects(session.send("동네 추천"));
  assert.equal((await session.send("동네 추천")).rows.length, 1);
  assert.equal(calls.filter(call => call.path.endsWith("/turns")).length, 1);
});

test("rejects duplicate submit and does not start another logical request", async () => {
  let release;
  const { session, calls } = fixture(call => {
    if (call.path === "/api/my/maru/conversations") return new Promise(resolve => { release = resolve; });
  });
  session.selectWorkplace(city);
  const pending = session.send("동네 추천").catch(error => error);
  await assert.rejects(session.send("동네 추천"), /이전 답변/);
  session.clear();
  release({});
  assert.equal((await pending).name, "AbortError");
  assert.equal(calls.length, 1);
});

test("invalid/missing workplace coordinates never fall back to demo or old coordinates", () => {
  for (const invalid of [{}, { ...city, work: [91, 129] }, { ...city, work: [35, NaN] }, { ...city, workplaceName: "" }]) {
    assert.throws(() => workplaceSelectionFromCity(invalid));
  }
});

test("COMMUTE candidates tolerate absent FINAL-only fields, reject invalid coordinates, and preserve empty results", () => {
  assert.deepEqual(commuteCandidateRows({ stage: "COMMUTE", candidates: [] }), []);
  assert.deepEqual(commuteCandidateRows(payload)[0].conditionChecks, []);
  assert.throws(() => commuteCandidateRows({ ...payload, candidates: [{ ...payload.candidates[0], latitude: 100 }] }));
  assert.throws(() => commuteCandidateRows({ stage: "FINAL", candidates: [] }));
});

test("revision conflict is not auto-retried and the next user retry uses a fresh revision and ID", async () => {
  let conflict = true;
  const f = fixture(call => {
    if (call.path.endsWith("/turns") && conflict) {
      conflict = false;
      f.conversations.set(call.path.split("/")[5], 7);
      throw Object.assign(new Error("conflict"), { status: 409 });
    }
  });
  f.session.selectWorkplace(city);
  await assert.rejects(f.session.send("동네 추천"));
  assert.equal(f.calls.filter(call => call.path.endsWith("/turns")).length, 1);
  await f.session.send("동네 추천");
  const turns = f.calls.filter(call => call.path.endsWith("/turns"));
  assert.equal(turns[1].body.expectedRevision, 7);
  assert.notEqual(turns[0].body.requestId, turns[1].body.requestId);
});

test("missing conversation is recreated on the next user request", async () => {
  let missing = true;
  const f = fixture(call => {
    if (call.path.endsWith("/turns") && missing) {
      missing = false;
      throw Object.assign(new Error("missing"), { status: 404 });
    }
  });
  f.session.selectWorkplace(city);
  await assert.rejects(f.session.send("동네 추천"));
  await f.session.send("동네 추천");
  assert.equal(f.calls.filter(call => call.path === "/api/my/maru/conversations").length, 2);
});

test("confirmation carries the same selected workplace", async () => {
  const f = fixture();
  f.session.selectWorkplace(city);
  await f.session.send("확인", { decision: "confirm" });
  const turn = f.calls.find(call => call.path.endsWith("/turns"));
  assert.equal(turn.body.conditionDecision, "confirm");
  assert.deepEqual(turn.body.workplaceSelection, workplaceSelectionFromCity(city));
});
