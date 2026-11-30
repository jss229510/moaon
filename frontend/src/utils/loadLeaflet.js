// Leaflet(지도)을 CDN에서 한 번만 불러온다. 마루 동네 찾기 화면들이 함께 쓴다.
const leafletUrl = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet";
let leafletPromise;

export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletPromise) return leafletPromise;

  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = leafletUrl + ".css";
  css.crossOrigin = "anonymous";
  css.integrity = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";
  const script = document.createElement("script");
  script.src = leafletUrl + ".js";
  script.crossOrigin = "anonymous";
  script.integrity = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";

  leafletPromise = new Promise((resolve, reject) => {
    script.onload = () => resolve(window.L);
    script.onerror = () => {
      script.remove();
      css.remove();
      leafletPromise = undefined;
      reject(new Error("지도 모듈을 불러올 수 없어요."));
    };
    document.head.append(css, script);
  });
  return leafletPromise;
}
