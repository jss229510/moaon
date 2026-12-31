import test from "node:test";
import assert from "node:assert/strict";
import { linkSocialAccount, loginWithKakaoCode, loginWithGoogleCode, loginWithNaverCode } from "./authStore.js";

test("Google 인증 응답을 서버로 보내고 기존 세션 형식으로 저장한다", async () => {
  const values = new Map();
  globalThis.window = {
    sessionStorage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) },
    localStorage: { removeItem() {} },
  };
  let sent;
  globalThis.fetch = async (path, options) => {
    sent = { path, options };
    return new Response(JSON.stringify({ userId: "google_test", email: "test@example.com", nickname: "테스트", token: "session" }), { status: 200 });
  };
  const result = await loginWithGoogleCode("fake-google-code", true);
  assert.equal(sent.path, "/api/users/login/google");
  assert.deepEqual(JSON.parse(sent.options.body), { code: "fake-google-code", termsAccepted: true });
  assert.equal(new Headers(sent.options.headers).get("X-Requested-With"), "XmlHttpRequest");
  assert.equal(result.user.userId, "google_test");
  assert.equal(JSON.parse(values.get("housingServerSession")).token, "session");
});

test("기존 계정 연결은 두 인증 정보를 보내고 성공 시 세션을 저장한다", async () => {
  const values = new Map();
  globalThis.window = {
    sessionStorage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) },
    localStorage: { removeItem() {} },
  };
  let sent;
  globalThis.fetch = async (path, options) => {
    sent = { path, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({ userId: "known", email: "test@example.com", nickname: "테스트", token: "session" }), { status: 200 });
  };
  const result = await linkSocialAccount({ linkTicket: "fake", userId: "known", password: "password" });
  assert.equal(sent.path, "/api/users/login/social/link");
  assert.deepEqual(sent.body, { linkTicket: "fake", userId: "known", password: "password" });
  assert.equal(result.user.userId, "known");
  assert.equal(JSON.parse(values.get("housingServerSession")).token, "session");
});

test("서버 인증 실패 시 세션을 생성하지 않는다", async () => {
  let saved = false;
  globalThis.window = {
    sessionStorage: { getItem: () => null, setItem: () => { saved = true; }, removeItem() {} },
    localStorage: { removeItem() {} },
  };
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "인증 실패" }), { status: 401 });
  const result = await loginWithGoogleCode("invalid");
  assert.equal(result.ok, false);
  assert.equal(saved, false);
});

test("기존 계정 충돌 시 연결 확인값만 전달하고 세션은 저장하지 않는다", async () => {
  let saved = false;
  globalThis.window = {
    sessionStorage: { getItem: () => null, setItem: () => { saved = true; }, removeItem() {} },
    localStorage: { removeItem() {} },
  };
  globalThis.fetch = async () => new Response(JSON.stringify({ linkTicket: "test-ticket" }), { status: 409 });
  const result = await loginWithGoogleCode("fake-code", true);
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.equal(result.linkTicket, "test-ticket");
  assert.equal(saved, false);
});


test("네이버와 카카오 인증 코드를 서버로 보내고 이메일이 없으면 안내한다", async () => {
  globalThis.window = {
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { removeItem() {} },
  };
  let sent;
  globalThis.fetch = async (path, options) => {
    sent = { path, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({ status: 422 }), { status: 422 });
  };
  const result = await loginWithNaverCode({ code: "code", state: "state", termsAccepted: true });
  assert.equal(sent.path, "/api/users/login/naver");
  assert.deepEqual(sent.body, { code: "code", state: "state", termsAccepted: true });
  assert.equal(result.status, 422);
  assert.match(result.message, /이메일 제공에 동의/);

  const kakao = await loginWithKakaoCode({ provider: "kakao", code: "code", state: "state", termsAccepted: true });
  assert.equal(sent.path, "/api/users/login/kakao");
  assert.deepEqual(sent.body, { code: "code", termsAccepted: true });
  assert.match(kakao.message, /카카오계정의 이메일/);
});
