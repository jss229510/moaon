import assert from "node:assert/strict";
import test from "node:test";
import { pageLayout } from "./pageLayout.js";

test("화면마다 바깥 틀을 고른다", () => {
  assert.deepEqual(pageLayout("login"), { container: "auth-container", standalone: true });
  assert.equal(pageLayout("conditions-edit").container, "onboarding-container");
  assert.equal(pageLayout("journey-analysis").container, "maru-analysis-container");
  assert.equal(pageLayout("moving-journey").container, "journey-container");
  assert.equal(pageLayout("landing").container, "container landing-container");
});

test("따로 정하지 않은 화면은 기본 틀과 상단 메뉴를 쓴다", () => {
  assert.deepEqual(pageLayout("support"), { container: "container", standalone: false });
  assert.deepEqual(pageLayout(undefined), { container: "container", standalone: false });
});

test("관리자 화면은 사이트 상단 메뉴를 쓰지 않는다", () => {
  assert.deepEqual(pageLayout("admin"), { container: "", standalone: true });
});
