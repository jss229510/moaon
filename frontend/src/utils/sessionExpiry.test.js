import test from "node:test";
import assert from "node:assert/strict";
import { getTokenExpiryMs, remainingSeconds, formatRemainingTime } from "./sessionExpiry.js";

const fakeJwt = claims => "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".signature";

test("reads the server-issued expiration without resetting it on reload", () => {
  const expiresAt = getTokenExpiryMs(fakeJwt({ exp: 1700007200 }));
  assert.equal(expiresAt, 1700007200000);
  assert.equal(formatRemainingTime(remainingSeconds(expiresAt, 1700000000000)), "02:00:00");
  assert.equal(formatRemainingTime(remainingSeconds(expiresAt, 1700000010000)), "01:59:50");
  assert.equal(formatRemainingTime(remainingSeconds(expiresAt, 1700007205000)), "00:00:00");
});

test("invalid or missing expiration does not show a fabricated countdown", () => {
  for (const token of [null, "", "bad", fakeJwt({}), fakeJwt({ exp: "1700007200" }), fakeJwt({ exp: -1 })]) {
    assert.equal(getTokenExpiryMs(token), null);
  }
  assert.equal(remainingSeconds(null), null);
});
