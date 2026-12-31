import test from "node:test";
import assert from "node:assert/strict";
import { captureOAuthCallback, takeOAuthCallback } from "./oauthRedirect.js";

function open(path, saved, provider = "naver") {
  const values = new Map(saved ? [[`housingOAuth:${provider}`, saved]] : []);
  const url = new URL(path, "http://localhost:5173");
  const replaced = [];
  globalThis.window = {
    location: { pathname: url.pathname, search: url.search },
    history: { replaceState: (state, title, next) => replaced.push(next) },
    sessionStorage: { getItem: (key) => values.get(key) ?? null, removeItem: (key) => values.delete(key) },
  };
  captureOAuthCallback();
  return { result: takeOAuthCallback(), replaced, values };
}
const saved = JSON.stringify({ state: "s1", termsAccepted: true });

test("state가 일치하면 코드를 한 번만 전달하고 주소에서 지운다", () => {
  const { result, replaced, values } = open("/oauth/callback/naver?code=abc&state=s1", saved);
  assert.deepEqual(result, { provider: "naver", termsAccepted: true, code: "abc", state: "s1" });
  assert.deepEqual(replaced, ["/"]);
  assert.equal(values.size, 0);
  assert.equal(takeOAuthCallback(), null);
});

test("state가 다르거나 저장값이 없으면 코드를 전달하지 않는다", () => {
  for (const value of [saved, null, "broken"]) {
    const { result } = open("/oauth/callback/naver?code=abc&state=other", value);
    assert.ok(result.error);
    assert.equal(result.code, undefined);
  }
});

test("사용자가 취소하면 취소 안내를 전달한다", () => {
  assert.equal(open("/oauth/callback/naver?error=access_denied&state=s1", saved).result.error, "로그인을 취소했어요.");
});

test("카카오 콜백도 처리하고 다른 제공자의 state는 받지 않는다", () => {
  const path = "/oauth/callback/kakao?code=abc&state=s1";
  assert.deepEqual(open(path, saved, "kakao").result, { provider: "kakao", termsAccepted: true, code: "abc", state: "s1" });
  assert.ok(open(path, saved, "naver").result.error);
});

test("다른 주소는 건드리지 않는다", () => {
  const { result, replaced } = open("/admin", saved);
  assert.equal(result, null);
  assert.deepEqual(replaced, []);
});
