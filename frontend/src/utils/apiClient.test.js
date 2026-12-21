import test from "node:test";
import assert from "node:assert/strict";
import { apiRequest } from "./apiClient.js";

test("preserves status/code and existing authentication/session behavior", async () => {
  const previousWindow = globalThis.window, previousFetch = globalThis.fetch;
  const storage = new Map([["housingServerSession", JSON.stringify({ userId: "test-user", token: "test-token" })]]);
  const events = [];
  globalThis.window = {
    sessionStorage: { getItem: key => storage.get(key), removeItem: key => storage.delete(key) },
    localStorage: { removeItem() {} }, dispatchEvent: event => events.push(event.type),
  };
  try {
    for (const [status, code] of [[409, "REVISION_CONFLICT"], [503, "SERVICE_NOT_CONFIGURED"]]) {
      globalThis.fetch = async (path, options) => {
        assert.equal(options.headers.get("Authorization"), "Bearer test-token");
        return new Response(JSON.stringify({ error_code: code }), { status });
      };
      await assert.rejects(apiRequest("/fake"), error => error.status === status && error.code === code);
      assert.ok(storage.has("housingServerSession"));
    }
    globalThis.fetch = async () => new Response(JSON.stringify({ revision: 4 }), { status: 200 });
    assert.deepEqual(await apiRequest("/fake"), { revision: 4 });
    globalThis.fetch = async () => new Response("", { status: 401 });
    await assert.rejects(apiRequest("/fake"), error => error.status === 401);
    assert.equal(storage.has("housingServerSession"), false);
    assert.deepEqual(events, ["housing:session-expired"]);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
  }
});
