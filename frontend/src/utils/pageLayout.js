// 화면(step)마다 쓰는 바깥 틀(main의 클래스)과 상단 메뉴 표시 여부를 정합니다.
const containers = {
  login: "auth-container",
  signup: "auth-container",
  onboarding: "onboarding-container",
  "conditions-edit": "onboarding-container",
  "journey-analysis": "maru-analysis-container",
  "custom-analysis": "maru-analysis-container",
  "moving-journey": "journey-container",
  landing: "container landing-container",
  admin: "",
};
const standaloneSteps = new Set(["login", "signup", "onboarding", "conditions-edit", "admin"]);

export function pageLayout(step) {
  return { container: containers[step] ?? "container", standalone: standaloneSteps.has(step) };
}
