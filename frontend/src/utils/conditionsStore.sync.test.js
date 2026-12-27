import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { REGIONS } from "../data/regions.js";

const bundle = await build({ entryPoints: ["src/utils/conditionsStore.js"], bundle: true,
  platform: "node", format: "esm", write: false });
const store = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

test("총괄의 광역 지역 검증 목록은 프론트 지역 목록과 같다", async () => {
  const catalog = JSON.parse(await readFile(new URL("../../../maru-ai/app/orchestration/broad_regions.json", import.meta.url), "utf8"));
  assert.deepEqual(catalog, REGIONS);
});

function setup() {
  const local = new Map();
  const session = new Map([["housingServerSession", JSON.stringify({ token: "test-token" })]]);
  const storage = (map) => ({ getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) });
  globalThis.window = { localStorage: storage(local), sessionStorage: storage(session), dispatchEvent() {} };
  return { local, session };
}

test("서버 저장 실패는 성공으로 보이지 않고 기존 로컬 조건을 보존한다", async () => {
  const { local } = setup();
  local.set(store.STORAGE_KEYS.conditions, JSON.stringify({ workRegion: { sido: "경기도", sigungu: "광명시" } }));
  globalThis.fetch = async () => new Response("failure", { status: 503 });
  const ok = await store.saveMoveConditions({ workRegion: { sido: "부산광역시", sigungu: "수영구" } });
  assert.equal(ok, false);
  assert.equal(store.loadMoveConditions().workRegion.sigungu, "광명시");
});

test("서버 성공을 기다린 후에만 새 조건을 반영한다", async () => {
  setup();
  let resolveFetch;
  globalThis.fetch = () => new Promise(resolve => { resolveFetch = resolve; });
  const pending = store.saveMoveConditions({ workRegion: { sido: "부산광역시", sigungu: "수영구" } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(store.loadMoveConditions(), null);
  resolveFetch(new Response("{}", { status: 200 }));
  assert.equal(await pending, true);
  assert.equal(store.loadMoveConditions().workRegion.sigungu, "수영구");
});

test("서버 저장은 요청 순서를 지키고 최신 조건을 남긴다", async () => {
  setup();
  const sent = [];
  let firstResolve;
  globalThis.fetch = async (_url, options) => {
    sent.push(JSON.parse(options.body).workRegion.sigungu);
    if (sent.length === 1) await new Promise(resolve => { firstResolve = resolve; });
    return new Response("{}", { status: 200 });
  };
  const first = store.saveMoveConditions({ workRegion: { sido: "경기도", sigungu: "광명시" } });
  await new Promise(resolve => setTimeout(resolve, 0));
  const second = store.saveMoveConditions({ workRegion: { sido: "부산광역시", sigungu: "수영구" } });
  assert.deepEqual(sent, ["광명시"]);
  firstResolve();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(sent, ["광명시", "수영구"]);
  assert.equal(store.loadMoveConditions().workRegion.sigungu, "수영구");
});

test("연속 저장 중 첫 요청만 성공하면 서버와 로컬에 성공한 변경이 남는다", async () => {
  const { local } = setup();
  local.set(store.STORAGE_KEYS.conditions, JSON.stringify({ depositBudget: 100, rentBudget: 40 }));
  let release, server;
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls += 1;
    if (calls === 1) {
      await new Promise(resolve => { release = resolve; });
      server = JSON.parse(options.body);
      return new Response("{}", { status: 200 });
    }
    return new Response("failure", { status: 503 });
  };
  const first = store.updateMoveConditions({ depositBudget: 200 });
  await new Promise(resolve => setTimeout(resolve, 0));
  const second = store.updateMoveConditions({ rentBudget: 60 });
  release();
  const results = await Promise.all([first, second]);
  assert.equal(results[0].ok, true);
  assert.equal(results[1].ok, false);
  assert.equal(server.depositBudget, 200);
  assert.equal(store.loadMoveConditions().depositBudget, server.depositBudget);
  assert.equal(store.loadMoveConditions().rentBudget, server.rentBudget);
});

test("연속된 부분 수정은 앞서 성공한 변경을 보존한다", async () => {
  const { local } = setup();
  local.set(store.STORAGE_KEYS.conditions, JSON.stringify({ dealType: "월세", depositBudget: 100, rentBudget: 40 }));
  let release;
  const sent = [];
  globalThis.fetch = async (_url, options) => {
    sent.push(JSON.parse(options.body));
    if (sent.length === 1) await new Promise(resolve => { release = resolve; });
    return new Response("{}", { status: 200 });
  };
  const first = store.updateMoveConditions({ depositBudget: 200 });
  await new Promise(resolve => setTimeout(resolve, 0));
  const second = store.updateMoveConditions({ rentBudget: 60 });
  release();
  await Promise.all([first, second]);
  assert.equal(sent[1].depositBudget, 200);
  assert.equal(sent[1].rentBudget, 60);
  assert.equal(store.loadMoveConditions().depositBudget, 200);
});

test("저장 진행 중 이전 서버 응답은 로컬 조건을 덮어쓰지 않는다", async () => {
  setup();
  let resolveSave;
  globalThis.fetch = async (_url, options = {}) => options.method === "PUT"
    ? new Promise(resolve => { resolveSave = resolve; })
    : new Response(JSON.stringify({ workRegion: { sido: "경기도", sigungu: "광명시" } }), { status: 200 });
  const pending = store.saveMoveConditions({ workRegion: { sido: "부산광역시", sigungu: "수영구" } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(await store.hydrateMoveConditions(), false);
  assert.equal(store.loadMoveConditions(), null);
  resolveSave(new Response("{}", { status: 200 }));
  assert.equal(await pending, true);
  assert.equal(store.loadMoveConditions().workRegion.sigungu, "수영구");
});

test("응답 전에 로그인 계정이 바뀌면 이전 계정의 조건을 로컬에 쓰지 않는다", async () => {
  const { session } = setup();
  let resolveFetch;
  globalThis.fetch = () => new Promise(resolve => { resolveFetch = resolve; });
  const pending = store.saveMoveConditions({ workRegion: { sido: "경기도", sigungu: "광명시" } });
  await new Promise(resolve => setTimeout(resolve, 0));
  session.set("housingServerSession", JSON.stringify({ token: "different-token" }));
  resolveFetch(new Response("{}", { status: 200 }));
  assert.equal(await pending, false);
  assert.equal(store.loadMoveConditions(), null);
});
