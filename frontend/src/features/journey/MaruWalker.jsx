// 마루 이동 애니메이션 컴포넌트를 표시합니다.
import React, { useEffect, useRef, useState } from "react";

// 환영 화면의 3D 마루.
// Meshy에서 파츠별로 나눈 모델(꼬리·양팔·모자·하체·머리·재킷)을 불러와
// 관절 위치에 피벗을 만들고, 제자리 걷기·꼬리 흔들기·포인터 시선 처리를 코드로 움직인다.
// 모델 파일은 public/models/maru/ 아래에 둔다. 불러오지 못하면 fallback을 보여준다.

const MODEL_DIR = `${import.meta.env.BASE_URL}models/maru/`;
const WALK_PERIOD = 3.6; // 초. 왼발·오른발을 한 번씩 드는 한 주기
const FACE_YAW = 0.3; // 오른쪽 위 집 쪽으로 살짝 돌아선 각도(라디안)
const ARM_DROP = 1.05; // T포즈 팔을 몸 옆으로 내리는 각도
const LOOK_YAW = 0.4; // 포인터를 따라 고개를 돌리는 최대 각도
const LOOK_PITCH = 0.16;

// FBX 노드 이름(model_partN) → 부위
const PART_ROLES = ["tail", "armRight", "armLeft", "hat", "legs", "head", "torso"];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function roleOf(object) {
  for (let node = object; node; node = node.parent) {
    const match = /part[_-]?(\d+)/i.exec(node.name ?? "");
    if (match) return PART_ROLES[Number(match[1])] ?? "body";
  }
  return "body";
}

// 양자화된(정수형) 속성은 행렬을 곱하면 값이 잘리므로 Float32로 풀어서 옮긴다.
function toFloatGeometry(THREE, source, uvMatrix) {
  const geometry = new THREE.BufferGeometry();
  const getters = ["getX", "getY", "getZ", "getW"];
  for (const name of ["position", "normal", "uv"]) {
    const attribute = source.getAttribute(name);
    if (!attribute) continue;
    const size = attribute.itemSize;
    const array = new Float32Array(attribute.count * size);
    for (let index = 0; index < attribute.count; index += 1) {
      for (let component = 0; component < size; component += 1) {
        array[index * size + component] = attribute[getters[component]](index);
      }
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  if (uvMatrix && geometry.getAttribute("uv")) geometry.getAttribute("uv").applyMatrix3(uvMatrix);
  if (source.index) geometry.setIndex(source.index.clone());
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  return geometry;
}

function disposeMaterial(material) {
  for (const item of [material].flat()) {
    if (!item) continue;
    for (const value of Object.values(item)) if (value?.isTexture) value.dispose();
    item.dispose();
  }
}

function makeShadowTexture(THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d");
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, "rgba(53, 52, 49, 0.32)");
  gradient.addColorStop(0.55, "rgba(53, 52, 49, 0.12)");
  gradient.addColorStop(1, "rgba(53, 52, 49, 0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

async function createMaruRig(THREE) {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import("three/addons/loaders/GLTFLoader.js"),
    import("three/addons/libs/meshopt_decoder.module.js"),
  ]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const textureLoader = new THREE.TextureLoader();
  const loadTexture = async (name, isColor) => {
    const texture = await textureLoader.loadAsync(MODEL_DIR + name);
    texture.flipY = false; // glTF UV 기준
    texture.anisotropy = 4;
    if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
  const [gltf, map, normalMap, roughnessMap] = await Promise.all([
    loader.loadAsync(MODEL_DIR + "maru.glb"),
    loadTexture("maru-basecolor.webp", true),
    loadTexture("maru-normal.webp", false),
    loadTexture("maru-roughness.webp", false),
  ]);
  return buildMaruRig(THREE, gltf, { map, normalMap, roughnessMap });
}

/** 불러온 glTF로 관절을 구성한다. { object, update(time, look), dispose }를 돌려준다. */
export function buildMaruRig(THREE, gltf, { map = null, normalMap = null, roughnessMap = null } = {}) {
  // 1) 모든 메시를 월드 좌표로 굽고(변환기마다 다른 노드 변환을 없앤다) 부위별로 모은다.
  gltf.scene.updateMatrixWorld(true);
  const pieces = [];
  gltf.scene.traverse((object) => {
    if (!object.isMesh) return;
    const sourceMap = [object.material].flat()[0]?.map;
    let uvMatrix = null;
    if (sourceMap) {
      sourceMap.updateMatrix();
      if (!sourceMap.matrix.equals(new THREE.Matrix3())) uvMatrix = sourceMap.matrix.clone();
    }
    const geometry = toFloatGeometry(THREE, object.geometry, uvMatrix);
    geometry.applyMatrix4(object.matrixWorld);
    pieces.push({ role: roleOf(object), geometry });
    object.geometry.dispose();
    disposeMaterial(object.material);
  });
  if (!pieces.length) throw new Error("마루 모델에서 메시를 찾지 못했어요.");

  // 2) 발바닥을 y=0, 키를 1로 맞춘다.
  const bounds = new THREE.Box3();
  pieces.forEach(({ geometry }) => { geometry.computeBoundingBox(); bounds.union(geometry.boundingBox); });
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const unit = 1 / size.y;
  const normalize = new THREE.Matrix4().makeScale(unit, unit, unit)
    .multiply(new THREE.Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z));
  const byRole = {};
  pieces.forEach((piece) => {
    piece.geometry.applyMatrix4(normalize);
    piece.geometry.computeBoundingBox();
    (byRole[piece.role] ??= []).push(piece);
  });
  const boxOf = (role) => {
    const box = new THREE.Box3();
    (byRole[role] ?? []).forEach(({ geometry }) => box.union(geometry.boundingBox));
    return box;
  };

  // 3) 재질: 텍스처는 웹용으로 줄인 파일을 쓴다. 금속성 맵은 거의 검정이라 metalness 0으로 둔다.
  const material = new THREE.MeshStandardMaterial({
    map, normalMap, roughnessMap, roughness: 1, metalness: 0,
    normalScale: new THREE.Vector2(0.7, 0.7),
  });
  // 하체는 한 덩어리라 셰이더에서 발 부분만 번갈아 들어 올린다.
  const stride = { value: new THREE.Vector2() };
  const legMaterial = material.clone();
  legMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uStride = stride;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform vec2 uStride;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        float footWeight = 1.0 - smoothstep(0.02, 0.2, transformed.y);
        float side = smoothstep(-0.03, 0.03, transformed.x);
        float lift = mix(uStride.x, uStride.y, side) * footWeight;
        transformed.y += lift;
        transformed.z += lift * 0.6;`);
  };
  legMaterial.customProgramCacheKey = () => "maru-legs";

  const meshesAt = (roles, origin, meshMaterial = material) => roles
    .flatMap((role) => byRole[role] ?? [])
    .map(({ geometry }) => {
      const mesh = new THREE.Mesh(geometry, meshMaterial);
      mesh.position.copy(origin).negate();
      return mesh;
    });
  const joint = (parent, parentOrigin, origin) => {
    const group = new THREE.Group();
    group.position.copy(origin).sub(parentOrigin);
    parent.add(group);
    return group;
  };

  // 4) 관절 구성: root(위아래 리듬) → upper(엉덩이 기준 무게 이동) → 어깨·목
  const zero = new THREE.Vector3();
  const root = new THREE.Group();
  const hasRig = ["legs", "torso", "head", "armLeft", "armRight"].every((role) => byRole[role]);

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.55),
    new THREE.MeshBasicMaterial({ map: makeShadowTexture(THREE), transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;

  const walker = new THREE.Group(); // 방향(집 쪽 + 포인터)
  walker.add(shadow);
  walker.add(root);

  let update;
  if (hasRig) {
    const legsBox = boxOf("legs");
    const headBox = boxOf("head");
    const hip = new THREE.Vector3(0, legsBox.max.y * 0.75, legsBox.getCenter(new THREE.Vector3()).z);
    const upper = joint(root, zero, hip);
    root.add(...meshesAt(["legs"], zero, legMaterial));
    upper.add(...meshesAt(["torso", "body"], hip));

    const neck = new THREE.Vector3(0, headBox.min.y + (headBox.max.y - headBox.min.y) * 0.12, headBox.getCenter(new THREE.Vector3()).z);
    const head = joint(upper, hip, neck);
    head.add(...meshesAt(["head", "hat"], neck));

    const shoulder = (role, side) => {
      const box = boxOf(role);
      const origin = new THREE.Vector3(side < 0 ? box.max.x : box.min.x, box.getCenter(new THREE.Vector3()).y, box.getCenter(new THREE.Vector3()).z);
      const swing = joint(upper, hip, origin);
      const rest = new THREE.Group();
      rest.rotation.z = side < 0 ? ARM_DROP : -ARM_DROP;
      rest.add(...meshesAt([role], origin));
      swing.add(rest);
      return swing;
    };
    const armRight = shoulder("armRight", -1); // 캐릭터 오른팔(화면 왼쪽, -x)
    const armLeft = shoulder("armLeft", 1);

    let tail = null;
    if (byRole.tail) {
      const box = boxOf("tail");
      const base = new THREE.Vector3(
        THREE.MathUtils.lerp(box.min.x, box.max.x, 0.75),
        THREE.MathUtils.lerp(box.min.y, box.max.y, 0.55),
        box.max.z,
      );
      tail = joint(root, zero, base);
      tail.add(...meshesAt(["tail"], base));
    }

    update = (time, look) => {
      const phase = (time / WALK_PERIOD) * Math.PI * 2;
      const step = Math.sin(phase);
      const bob = Math.abs(step) * 0.011; // 한 발로 디딜 때 살짝 올라간다
      stride.value.set(Math.max(0, step) * 0.032, Math.max(0, -step) * 0.032);
      root.position.y = bob;
      upper.rotation.z = -step * 0.03; // 디딘 발 쪽으로 무게를 싣는다
      armRight.rotation.x = step * 0.16; // 발과 반대로 팔을 흔든다
      armLeft.rotation.x = -step * 0.16;
      head.rotation.set(
        look.pitch + Math.sin(phase * 2) * 0.012,
        look.yaw,
        -upper.rotation.z * 0.7 - look.yaw * 0.08,
      );
      if (tail) {
        tail.rotation.y = Math.sin(phase + 0.8) * 0.09;
        tail.rotation.x = Math.sin(phase * 2 + 0.4) * 0.02;
      }
      walker.rotation.y = FACE_YAW + look.yaw * 0.25;
      shadow.scale.setScalar(1 - bob * 4);
    };
  } else {
    // 파츠 이름을 찾지 못한 모델: 통째로 천천히 위아래로만 움직인다.
    root.add(...pieces.map(({ geometry }) => new THREE.Mesh(geometry, material)));
    update = (time, look) => {
      const step = Math.sin((time / WALK_PERIOD) * Math.PI * 2);
      root.position.y = Math.abs(step) * 0.011;
      root.rotation.z = -step * 0.02;
      walker.rotation.y = FACE_YAW + look.yaw * 0.35;
    };
  }

  const dispose = () => {
    pieces.forEach(({ geometry }) => geometry.dispose());
    [material, legMaterial].forEach(disposeMaterial);
    shadow.geometry.dispose();
    disposeMaterial(shadow.material);
  };

  return { object: walker, update, dispose };
}

async function startMaruScene(canvas, signal) {
  const THREE = await import("three");
  if (signal.aborted) return () => {};

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;

  let rig;
  try {
    rig = await createMaruRig(THREE);
  } catch (error) {
    renderer.dispose();
    throw error;
  }
  const teardownRig = () => { rig.dispose(); renderer.dispose(); };
  if (signal.aborted) { teardownRig(); return () => {}; }

  const scene = new THREE.Scene();
  scene.add(rig.object);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xe9dfcf, 1.5));
  const key = new THREE.DirectionalLight(0xfff4e6, 2.2);
  key.position.set(1.6, 2.4, 2.2);
  const fill = new THREE.DirectionalLight(0xe4ecff, 0.7);
  fill.position.set(-2, 1, 1.5);
  const rim = new THREE.DirectionalLight(0xffffff, 1.1);
  rim.position.set(-0.6, 1.8, -2.2);
  scene.add(key, fill, rim);

  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
  camera.position.set(0, 0.58, 2.75);
  camera.lookAt(0, 0.5, 0);

  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const pointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
  const look = { yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0 };
  const still = { yaw: 0, pitch: 0 };
  let elapsed = 0;
  let last = performance.now();
  let onScreen = true;

  const render = () => renderer.render(scene, camera);
  const frame = (now) => {
    const delta = Math.min(0.05, (now - last) / 1000);
    last = now;
    elapsed += delta;
    const ease = 1 - Math.exp(-delta * 3.5); // 포인터를 부드럽게 늦게 따라간다
    look.yaw += (look.targetYaw - look.yaw) * ease;
    look.pitch += (look.targetPitch - look.pitch) * ease;
    rig.update(elapsed, look);
    render();
  };
  const sync = () => {
    const reduced = motionQuery.matches;
    const animate = onScreen && !document.hidden && !reduced;
    last = performance.now();
    renderer.setAnimationLoop(animate ? frame : null);
    if (reduced) { rig.update(0, still); render(); }
  };

  const resize = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  };

  const resetLook = () => { look.targetYaw = 0; look.targetPitch = 0; };
  const onPointerMove = (event) => {
    if (event.pointerType === "touch" || !pointerQuery.matches || motionQuery.matches) return;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - (rect.left + rect.width / 2)) / (window.innerWidth / 2);
    const y = (event.clientY - (rect.top + rect.height * 0.3)) / (window.innerHeight / 2);
    look.targetYaw = clamp(x, -1, 1) * LOOK_YAW;
    look.targetPitch = clamp(y, -1, 1) * LOOK_PITCH;
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  const visibilityObserver = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; sync(); });
  visibilityObserver.observe(canvas);
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", resetLook);
  document.addEventListener("visibilitychange", sync);
  motionQuery.addEventListener("change", sync);
  pointerQuery.addEventListener("change", resetLook);

  resize();
  rig.update(0, still);
  render();
  sync();

  return () => {
    renderer.setAnimationLoop(null);
    resizeObserver.disconnect();
    visibilityObserver.disconnect();
    window.removeEventListener("pointermove", onPointerMove);
    document.documentElement.removeEventListener("pointerleave", resetLook);
    document.removeEventListener("visibilitychange", sync);
    motionQuery.removeEventListener("change", sync);
    pointerQuery.removeEventListener("change", resetLook);
    teardownRig();
  };
}

/**
 * @param {object} props
 * @param {React.ReactNode} props.fallback  WebGL이 없거나 모델을 불러오지 못했을 때 보여줄 내용
 */
export default function MaruWalker({ fallback }) {
  const canvasRef = useRef(null);
  const [status, setStatus] = useState("loading"); // loading | ready | failed

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const controller = new AbortController();
    let stop = () => {};
    startMaruScene(canvas, controller.signal)
      .then((cleanup) => {
        if (controller.signal.aborted) { cleanup(); return; }
        stop = cleanup;
        setStatus("ready");
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.warn("[MaruWalker] 3D 마루를 불러오지 못해 기본 이미지로 보여줘요.", error);
        setStatus("failed");
      });
    return () => { controller.abort(); stop(); };
  }, []);

  return (
    <div className={`maru-walker is-${status}`}>
      {status !== "failed" && (
        <canvas ref={canvasRef} className="maru-walker-canvas" role="img" aria-label="새집 쪽을 바라보며 제자리에서 천천히 걷는 마루" />
      )}
      {status === "failed" && fallback}
    </div>
  );
}
