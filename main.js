import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// ---------------------------------------------------------------------------
// Configuration & Constants
// ---------------------------------------------------------------------------
const STEP_HEIGHT = 0.28;
const STEP_DEPTH = 0.42;
const DEFAULT_STAIR_WIDTH = 1.5;
const DEFAULT_STAIR_LANDING = 0.8;

const DEFAULTS = {
  ambientIntensity: 0.35,
  starBrightness: 1.0,
  fogDensity: 0.014,
  newHeight: 2.8,
  randomSceneCount: 60,
  randomSceneType: "plaza",
  exploreMode: "high",
  showMarkings: true,
  showForest: true,
  showGrid: false,
  cameraPos: new THREE.Vector3(11.5, 6.8, 13.5),
  cameraTarget: new THREE.Vector3(0, 1.8, -0.5),
};

const LIGHT_COLOR_PRESETS = ["#fff1d6", "#bcd8ff", "#ffc88a", "#dfd2ff", "#b8f2e6"];
const state = { ...DEFAULTS };

// Staircase records
let nextStairId = 1;
const staircases = [];
let selectedStairId = null;
const selectedStairIds = new Set();

// Point light records
let nextLightId = 1;
const pointLights = [];
let selectedLightId = null;

// Undo history stack (stores serializable snapshots)
const MAX_UNDO = 50;
const undoStack = [];
let pendingDragSnapshot = null;

// Auto-explore camera state
let autoExplore = false;
let exploreTime = 0;
let exploreAngle = 0;
let exploreBaseRadius = 16;
const exploreCenter = new THREE.Vector3(0, 1.8, 0);
const exploreDesiredPos = new THREE.Vector3();
const exploreDesiredTarget = new THREE.Vector3();

// Automatic 30s showcase cycle (Explore orbit styles <-> Walker, rotating scene types)
const AUTO_CYCLE_SECONDS = 30;
const EXPLORE_CYCLE_ORDER = ["high", "trees", "street", "overhead"];
const SCENE_TYPE_ORDER = [
  "plaza",
  "walled-park",
  "ceremonial",
  "blue-pool",
  "stair-citadel",
  "step-terrace",
  "inverted-spires",
  "pyramid-duality",
];
let exploreCycleIndex = 0;
let sceneTypeCycleIndex = 0;
let autoCycleEnabled = false;
let autoCycleTimer = 0;
let isPaused = false;
let simTime = 0;

// ---------------------------------------------------------------------------
// Renderer, Scene, Camera, Controls
// ---------------------------------------------------------------------------
const canvas = document.getElementById("scene-canvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color("#03060f");
scene.fog = new THREE.FogExp2("#03060f", state.fogDensity);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  300
);
camera.position.copy(DEFAULTS.cameraPos);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(DEFAULTS.cameraTarget);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = Math.PI / 2 - 0.02;
controls.minDistance = 2.5;
controls.maxDistance = 85;
controls.update();

// ---------------------------------------------------------------------------
// Procedural Concrete Textures
// ---------------------------------------------------------------------------
function createConcreteTextures({ size = 512, tiles = 2, baseTone = 128, jointAlpha = 0.18 } = {}) {
  const colorCanvas = document.createElement("canvas");
  const roughCanvas = document.createElement("canvas");
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext("2d");
  const rCtx = roughCanvas.getContext("2d");

  cCtx.fillStyle = `rgb(${baseTone}, ${baseTone + 2}, ${baseTone + 4})`;
  cCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = "rgb(212, 212, 212)";
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 650; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 8 + Math.random() * 44;
    const delta = (Math.random() - 0.5) * 26;
    const v = Math.max(0, Math.min(255, Math.round(baseTone + delta)));
    cCtx.fillStyle = `rgba(${v}, ${v + 1}, ${v + 3}, 0.08)`;
    cCtx.beginPath();
    cCtx.arc(x, y, r, 0, Math.PI * 2);
    cCtx.fill();

    const rv = Math.max(150, Math.min(250, Math.round(212 + (Math.random() - 0.5) * 60)));
    rCtx.fillStyle = `rgba(${rv}, ${rv}, ${rv}, 0.12)`;
    rCtx.beginPath();
    rCtx.arc(x, y, r * 0.85, 0, Math.PI * 2);
    rCtx.fill();
  }

  const imgData = cCtx.getImageData(0, 0, size, size);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const grain = (Math.random() - 0.5) * 18;
    data[i] = Math.max(0, Math.min(255, data[i] + grain));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + grain));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + grain));
  }
  cCtx.putImageData(imgData, 0, 0);

  if (jointAlpha > 0 && tiles > 0) {
    const step = size / tiles;
    cCtx.strokeStyle = `rgba(32, 36, 42, ${jointAlpha})`;
    cCtx.lineWidth = 2;
    rCtx.strokeStyle = "rgba(245, 245, 245, 0.45)";
    rCtx.lineWidth = 2;
    for (let i = 0; i <= tiles; i++) {
      const p = i * step;
      cCtx.beginPath();
      cCtx.moveTo(p, 0);
      cCtx.lineTo(p, size);
      cCtx.moveTo(0, p);
      cCtx.lineTo(size, p);
      cCtx.stroke();

      rCtx.beginPath();
      rCtx.moveTo(p, 0);
      rCtx.lineTo(p, size);
      rCtx.moveTo(0, p);
      rCtx.lineTo(size, p);
      rCtx.stroke();
    }
  }

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = colorMap.wrapT = THREE.RepeatWrapping;

  const roughMap = new THREE.CanvasTexture(roughCanvas);
  roughMap.wrapS = roughMap.wrapT = THREE.RepeatWrapping;

  return { colorMap, roughMap };
}

function createGlowTexture() {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2
  );
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.22, "rgba(255, 248, 232, 0.72)");
  grad.addColorStop(0.55, "rgba(255, 232, 195, 0.18)");
  grad.addColorStop(1, "rgba(255, 220, 160, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------------------
// Scene Builders
// ---------------------------------------------------------------------------
function buildFloor() {
  const { colorMap, roughMap } = createConcreteTextures({
    size: 512,
    tiles: 2,
    baseTone: 118,
    jointAlpha: 0.22,
  });
  colorMap.repeat.set(16, 16);
  roughMap.repeat.set(16, 16);

  const floorGeo = new THREE.PlaneGeometry(140, 140);
  const floorMat = new THREE.MeshStandardMaterial({
    map: colorMap,
    roughnessMap: roughMap,
    bumpMap: roughMap,
    bumpScale: 0.03,
    roughness: 0.9,
    metalness: 0.04,
    // Skip pixels marked by hole stencil masks so inverted pits & shafts cut right through the floor
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.KeepStencilOp,
  });

  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.renderOrder = 1;
  floor.name = "concrete-floor";
  scene.add(floor);
  return floor;
}

function buildStars() {
  const count = 2400;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const u = Math.random();
    const v = Math.random();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(Math.pow(v, 0.62));
    const radius = 95 + Math.random() * 55;

    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi) + 2;
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const tint = Math.random();
    const brightness = 0.6 + Math.random() * 0.4;
    if (tint < 0.2) {
      color.setRGB(0.78 * brightness, 0.86 * brightness, 1.0 * brightness);
    } else if (tint > 0.85) {
      color.setRGB(1.0 * brightness, 0.92 * brightness, 0.78 * brightness);
    } else {
      color.setRGB(brightness, brightness, brightness);
    }
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 0.75,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    fog: false,
  });

  const stars = new THREE.Points(geo, mat);
  stars.name = "starfield";
  scene.add(stars);
  return { stars, material: mat };
}

const hemiLight = new THREE.HemisphereLight("#4e6a9c", "#1b2029", state.ambientIntensity);
scene.add(hemiLight);

const lightsRoot = new THREE.Group();
lightsRoot.name = "point-lights-root";
scene.add(lightsRoot);

const sharedGlowTexture = createGlowTexture();
const sharedBulbGeo = new THREE.SphereGeometry(0.2, 24, 24);
const sharedRingGeo = new THREE.RingGeometry(0.32, 0.38, 32);

function getSelectedLight() {
  return pointLights.find((l) => l.id === selectedLightId) || null;
}

function updateLightSelectionVisuals() {
  for (const item of pointLights) {
    item.ring.visible = item.id === selectedLightId;
  }
}

function applyLightProps(item) {
  item.pointLight.color.set(item.color);
  item.bulbMat.color.set(item.color);
  item.haloMat.color.set(item.color);
  item.ringMat.color.set(item.color);

  item.pointLight.intensity = item.intensity;
  item.pointLight.distance = item.distance;
  item.pointLight.castShadow = item.castShadows;

  const glowScale = 0.8 + (item.intensity / 80) * 1.6;
  item.halo.scale.set(glowScale, glowScale, 1);
  item.haloMat.opacity = Math.min(1, 0.15 + (item.intensity / 120) * 0.75);

  item.rig.position.set(item.x, item.y, item.z);
}

function addPointLight(options = {}) {
  const id = nextLightId++;
  const presetColor = LIGHT_COLOR_PRESETS[(id - 1) % LIGHT_COLOR_PRESETS.length];

  const rig = new THREE.Group();
  rig.name = `point-light-${id}`;

  const color = options.color ?? presetColor;
  const intensity = options.intensity ?? 80;
  const distance = options.distance ?? 55;
  const castShadows = options.castShadows ?? id <= 3;

  const pointLight = new THREE.PointLight(color, intensity, distance, 2);
  pointLight.castShadow = castShadows;
  pointLight.shadow.mapSize.set(1024, 1024);
  pointLight.shadow.bias = -0.0005;
  pointLight.shadow.normalBias = 0.02;
  rig.add(pointLight);

  const bulbMat = new THREE.MeshBasicMaterial({ color });
  const bulb = new THREE.Mesh(sharedBulbGeo, bulbMat);
  bulb.userData.lightId = id;
  rig.add(bulb);

  const haloMat = new THREE.SpriteMaterial({
    map: sharedGlowTexture,
    color,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(haloMat);
  rig.add(halo);

  const ringMat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(sharedRingGeo, ringMat);
  rig.add(ring);

  lightsRoot.add(rig);

  const item = {
    id,
    name: options.name || `Light ${id}`,
    color,
    intensity,
    distance,
    x: options.x ?? 1.8,
    y: options.y ?? 7.5,
    z: options.z ?? 2.0,
    hover: options.hover ?? true,
    castShadows,
    phase: options.phase ?? Math.random() * Math.PI * 2,
    rig,
    pointLight,
    bulb,
    bulbMat,
    halo,
    haloMat,
    ring,
    ringMat,
  };

  pointLights.push(item);
  selectedLightId = id;
  applyLightProps(item);
  updateLightSelectionVisuals();
  refreshLightUI();
  return item;
}

function addNewPointLightFromUI() {
  const selStair = getSelectedStair();
  const selLight = getSelectedLight();
  let x = 0;
  let y = 7.5;
  let z = 0;

  if (selLight) {
    // Spread new lights neatly near the selected light
    const angle = pointLights.length * 1.1;
    x = selLight.x + Math.cos(angle) * 4.5;
    z = selLight.z + Math.sin(angle) * 4.5;
    y = selLight.y;
  } else if (selStair) {
    x = selStair.x + 1.8;
    z = selStair.z - 1.5;
    y = getStairTopY(selStair) + 4.5;
  }

  addPointLight({
    x: Number(x.toFixed(1)),
    y: Number(y.toFixed(1)),
    z: Number(z.toFixed(1)),
  });
}

function deleteSelectedLight() {
  const idx = pointLights.findIndex((l) => l.id === selectedLightId);
  if (idx === -1) return;
  const [removed] = pointLights.splice(idx, 1);
  lightsRoot.remove(removed.rig);
  removed.bulbMat.dispose();
  removed.haloMat.dispose();
  removed.ringMat.dispose();
  removed.pointLight.dispose();
  selectedLightId = pointLights.length > 0 ? pointLights[Math.max(0, idx - 1)].id : null;
  updateLightSelectionVisuals();
  refreshLightUI();
}

function resetLights() {
  while (pointLights.length > 0) {
    const l = pointLights.pop();
    lightsRoot.remove(l.rig);
    l.bulbMat.dispose();
    l.haloMat.dispose();
    l.ringMat.dispose();
    l.pointLight.dispose();
  }
  nextLightId = 1;
  addPointLight({
    x: 1.8,
    y: 7.5,
    z: 2.0,
    color: "#fff1d6",
    intensity: 80,
    distance: 55,
    hover: true,
    castShadows: true,
    phase: 0,
  });
}

// ---------------------------------------------------------------------------
// Staircase System (Stackable, Selectable, Solid Support Blocks)
// ---------------------------------------------------------------------------
const stairTextures = createConcreteTextures({
  size: 512,
  tiles: 0,
  baseTone: 132,
  jointAlpha: 0,
});
stairTextures.colorMap.repeat.set(0.35, 0.35);
stairTextures.roughMap.repeat.set(0.35, 0.35);

const stairMaterialBase = new THREE.MeshStandardMaterial({
  map: stairTextures.colorMap,
  roughnessMap: stairTextures.roughMap,
  bumpMap: stairTextures.roughMap,
  bumpScale: 0.025,
  roughness: 0.86,
  metalness: 0.05,
});

const stairMaterialSelected = stairMaterialBase.clone();
stairMaterialSelected.emissive = new THREE.Color("#ffd79a");
stairMaterialSelected.emissiveIntensity = 0.14;

const staircasesRoot = new THREE.Group();
staircasesRoot.name = "staircases-root";
scene.add(staircasesRoot);

const holeMaskMat = new THREE.MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
  stencilWrite: true,
  stencilRef: 1,
  stencilFunc: THREE.AlwaysStencilFunc,
  stencilZPass: THREE.ReplaceStencilOp,
});

const HOLE_GLOW_PALETTE = ["#ffb454", "#5ed4ff", "#ffe07a", "#b896ff", "#7ef2d4", "#ff7e6b"];

const holeWallMat = new THREE.MeshStandardMaterial({
  color: "#6a7282",
  roughness: 0.85,
  metalness: 0.08,
  side: THREE.DoubleSide,
  flatShading: true,
});

const holeRimMat = new THREE.LineBasicMaterial({
  color: "#808aa0",
  transparent: true,
  opacity: 0.45,
});

function isHoleType(type) {
  return type === "block-hole" || type === "pyramid-hole";
}

function getStairTopY(stair) {
  if (isHoleType(stair.type)) return 0;
  return stair.type === "block" || stair.type === "pyramid" || stair.type === "inverted-pyramid"
    ? stair.baseY + stair.height
    : stair.baseY + stair.steps * STEP_HEIGHT;
}

function getStairTotalDepth(stair) {
  return stair.type === "block" ||
    stair.type === "pyramid" ||
    stair.type === "inverted-pyramid" ||
    isHoleType(stair.type)
    ? stair.landing
    : stair.steps * STEP_DEPTH + stair.landing;
}

function createBlockHoleGeometry(width, holeDepth, length) {
  const hw = width / 2;
  const d = -Math.max(0.5, holeDepth);
  // Rim at y = 0, shaft descending to y = d, local origin at front-center (0, 0, 0)
  const flt = [-hw, 0, 0];
  const frt = [hw, 0, 0];
  const brt = [hw, 0, -length];
  const blt = [-hw, 0, -length];
  const flb = [-hw, d, 0];
  const frb = [hw, d, 0];
  const brb = [hw, d, -length];
  const blb = [-hw, d, -length];

  const positions = new Float32Array([
    // Front wall (inward normal -Z)
    ...flt, ...frb, ...flb,  ...flt, ...frt, ...frb,
    // Right wall (inward normal -X)
    ...frt, ...brb, ...frb,  ...frt, ...brt, ...brb,
    // Back wall (inward normal +Z)
    ...brt, ...blb, ...brb,  ...brt, ...blt, ...blb,
    // Left wall (inward normal +X)
    ...blt, ...flb, ...blb,  ...blt, ...flt, ...flb,
    // Bottom floor of pit (upward normal +Y)
    ...flb, ...brb, ...blb,  ...flb, ...frb, ...brb,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function createPyramidHoleGeometry(width, holeDepth, length) {
  const hw = width / 2;
  const d = -Math.max(0.5, holeDepth);
  const fl = [-hw, 0, 0];
  const fr = [hw, 0, 0];
  const br = [hw, 0, -length];
  const bl = [-hw, 0, -length];
  const apex = [0, d, -length / 2];

  const positions = new Float32Array([
    // Four inward-sloping triangular faces converging down to apex (inward/upward normals)
    ...fl, ...fr, ...apex,
    ...fr, ...br, ...apex,
    ...br, ...bl, ...apex,
    ...bl, ...fl, ...apex,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildHoleExtras(hole) {
  const group = new THREE.Group();
  group.name = `hole-extras-${hole.id}`;

  const rand = createSeededRand((hole.windowSeed ?? hole.id * 71) + 409);
  const glowHex =
    hole.glowColor || HOLE_GLOW_PALETTE[Math.floor(rand() * HOLE_GLOW_PALETTE.length)];

  // Stencil mask plane right on the floor opening so floor pixels are skipped here
  const maskGeo = new THREE.PlaneGeometry(hole.width, hole.landing);
  maskGeo.rotateX(-Math.PI / 2);
  maskGeo.translate(0, 0.004, -hole.landing / 2);
  const maskMesh = new THREE.Mesh(maskGeo, holeMaskMat);
  maskMesh.renderOrder = 0;
  maskMesh.userData.stairId = hole.id;
  group.add(maskMesh);

  // Subtle glowing rim outline matching the inner hole illumination
  const rimPts = new Float32Array([
    -hole.width / 2, 0.01, 0,
     hole.width / 2, 0.01, 0,
     hole.width / 2, 0.01, -hole.landing,
    -hole.width / 2, 0.01, -hole.landing,
  ]);
  const rimGeo = new THREE.BufferGeometry();
  rimGeo.setAttribute("position", new THREE.BufferAttribute(rimPts, 3));
  const rimMat = new THREE.LineBasicMaterial({
    color: glowHex,
    transparent: true,
    opacity: 0.72,
  });
  const rimLoop = new THREE.LineLoop(rimGeo, rimMat);
  rimLoop.renderOrder = 2;
  group.add(rimLoop);

  const holeDepth = Math.max(0.5, hole.height);
  const maxSpan = Math.max(hole.width, hole.landing);
  const minSpan = Math.min(hole.width, hole.landing);

  // Inner point light illuminating the pit walls and spilling glow out onto the concrete rim.
  // Scale intensity and depth smoothly so large pits stay evenly lit instead of having a harsh central hotspot.
  const lightY = -Math.max(0.35, Math.min(holeDepth * 0.55, 2.6));
  const lightIntensity = THREE.MathUtils.clamp(20 + maxSpan * 3.8 + holeDepth * 2.2, 22, 95);
  const lightDist = Math.max(7.5, maxSpan * 3.2 + holeDepth * 1.5);
  const innerLight = new THREE.PointLight(glowHex, lightIntensity, lightDist, 1.4);
  innerLight.position.set(0, lightY, -hole.landing / 2);
  innerLight.castShadow = false;
  group.add(innerLight);

  let glowMatRef = null;
  let baseGlowOpacity = 0.52;
  if (hole.type === "block-hole") {
    // Flat horizontal ambient tint + radial glow lying flush on the pit floor.
    // Unlike a camera-facing Sprite, this never clips through the pit walls when viewed from above.
    const baseFillGeo = new THREE.PlaneGeometry(hole.width * 0.99, hole.landing * 0.99);
    baseFillGeo.rotateX(-Math.PI / 2);
    baseFillGeo.translate(0, -holeDepth + 0.025, -hole.landing / 2);
    const baseFillMat = new THREE.MeshBasicMaterial({
      color: glowHex,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const baseFill = new THREE.Mesh(baseFillGeo, baseFillMat);
    baseFill.renderOrder = 2;
    group.add(baseFill);

    const floorGlowGeo = new THREE.PlaneGeometry(hole.width * 0.98, hole.landing * 0.98);
    floorGlowGeo.rotateX(-Math.PI / 2);
    floorGlowGeo.translate(0, -holeDepth + 0.045, -hole.landing / 2);
    const floorGlowMat = new THREE.MeshBasicMaterial({
      map: sharedGlowTexture,
      color: glowHex,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const floorGlow = new THREE.Mesh(floorGlowGeo, floorGlowMat);
    floorGlow.renderOrder = 2;
    group.add(floorGlow);
    glowMatRef = floorGlowMat;
    baseGlowOpacity = 0.52;
  } else {
    // Contained soft core near the apex of an inverted pyramid hole
    const coreHaloMat = new THREE.SpriteMaterial({
      map: sharedGlowTexture,
      color: glowHex,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreHalo = new THREE.Sprite(coreHaloMat);
    coreHalo.position.set(0, -Math.max(0.25, holeDepth * 0.78), -hole.landing / 2);
    const coreScale = Math.min(minSpan * 0.48, holeDepth * 0.85);
    coreHalo.scale.set(coreScale, coreScale, 1);
    coreHalo.renderOrder = 2;
    group.add(coreHalo);
    glowMatRef = coreHaloMat;
    baseGlowOpacity = 0.68;
  }

  if (hole.flickerFire) {
    fireHoleItems.push({
      group,
      light: innerLight,
      baseIntensity: lightIntensity,
      glowMat: glowMatRef,
      baseOpacity: baseGlowOpacity,
      rimMat,
      worldX: hole.x,
      worldZ: hole.z - hole.landing / 2,
      phase: rand() * Math.PI * 2,
      speed: 1.4 + rand() * 0.9,
      calmLevel: 0.45 + rand() * 0.3,
    });
  }

  return group;
}

function createPyramidGeometry(width, height, depth) {
  const hw = width / 2;
  // Local origin at front-bottom-center (0, 0, 0), extending toward -Z (z in [-depth, 0])
  const fl = [-hw, 0, 0];
  const fr = [hw, 0, 0];
  const br = [hw, 0, -depth];
  const bl = [-hw, 0, -depth];
  const apex = [0, height, -depth / 2];

  // Counter-clockwise winding when viewed from outside for each face
  const positions = new Float32Array([
    // Front
    ...fl, ...fr, ...apex,
    // Right
    ...fr, ...br, ...apex,
    // Back
    ...br, ...bl, ...apex,
    // Left
    ...bl, ...fl, ...apex,
    // Base (facing -Y)
    ...fl, ...bl, ...br,
    ...fl, ...br, ...fr,
  ]);

  const uvs = new Float32Array([
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 0, 1, 1, 1,
    0, 0, 1, 1, 1, 0,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function createInvertedPyramidGeometry(width, height, depth) {
  const hw = width / 2;
  // Local origin at front-bottom-center (0, 0, 0), extending toward -Z (z in [-depth, 0]).
  // Tip/apex points down at y = 0; flat top base sits at y = height.
  const fl = [-hw, height, 0];
  const fr = [hw, height, 0];
  const br = [hw, height, -depth];
  const bl = [-hw, height, -depth];
  const apex = [0, 0, -depth / 2];

  // Counter-clockwise winding when viewed from outside for each face
  const positions = new Float32Array([
    // Front
    ...apex, ...fr, ...fl,
    // Right
    ...apex, ...br, ...fr,
    // Back
    ...apex, ...bl, ...br,
    // Left
    ...apex, ...fl, ...bl,
    // Top flat base (facing +Y)
    ...fl, ...fr, ...br,
    ...fl, ...br, ...bl,
  ]);

  const uvs = new Float32Array([
    0.5, 0, 1, 1, 0, 1,
    0.5, 0, 1, 1, 0, 1,
    0.5, 0, 1, 1, 0, 1,
    0.5, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function getBlockCutoutRect(block) {
  if (block.type !== "block" || !block.hasCutout) return null;
  if (block.height < 1.8 || block.width < 1.2) return null;

  const rand = createSeededRand((block.windowSeed ?? block.id * 97) + 333);
  const hw = block.width / 2;
  // Choose either a tall portal/tunnel near the lower half or a centered floating cutout
  const isPortal = rand() < 0.45 && block.height >= 2.2;
  const cw = Math.max(0.45, Math.min(block.width - 0.55, block.width * (0.42 + rand() * 0.18)));
  const maxCh = isPortal ? block.height * 0.62 : block.height - 0.85;
  const ch = Math.max(0.55, Math.min(maxCh, block.height * (0.32 + rand() * 0.22)));
  const y0 = isPortal
    ? Math.max(0.28, (block.height - ch) * 0.22)
    : (block.height - ch) * (0.42 + rand() * 0.18);

  return {
    x0: -cw / 2,
    x1: cw / 2,
    y0: Math.max(0.2, y0),
    y1: Math.min(block.height - 0.35, y0 + ch),
  };
}

function buildStairGeometry(stair) {
  if (stair.type === "block-hole") {
    return createBlockHoleGeometry(stair.width, stair.height, stair.landing);
  }
  if (stair.type === "pyramid-hole") {
    return createPyramidHoleGeometry(stair.width, stair.height, stair.landing);
  }
  if (stair.type === "block") {
    const cutout = getBlockCutoutRect(stair);
    if (cutout) {
      const hw = stair.width / 2;
      const shape = new THREE.Shape();
      shape.moveTo(-hw, 0);
      shape.lineTo(hw, 0);
      shape.lineTo(hw, stair.height);
      shape.lineTo(-hw, stair.height);
      shape.closePath();

      const holePath = new THREE.Path();
      holePath.moveTo(cutout.x0, cutout.y0);
      holePath.lineTo(cutout.x1, cutout.y0);
      holePath.lineTo(cutout.x1, cutout.y1);
      holePath.lineTo(cutout.x0, cutout.y1);
      holePath.closePath();
      shape.holes.push(holePath);

      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: stair.landing,
        bevelEnabled: false,
      });
      // Extrude runs along +Z; shift to z in [-landing, 0] with front-bottom-center at (0, 0, 0)
      geo.translate(0, 0, -stair.landing);
      geo.computeVertexNormals();
      return geo;
    }

    const geo = new THREE.BoxGeometry(stair.width, stair.height, stair.landing);
    // Keep front-bottom-center at local (0, 0, 0), extending toward -Z
    geo.translate(0, stair.height / 2, -stair.landing / 2);
    return geo;
  }

  if (stair.type === "pyramid") {
    return createPyramidGeometry(stair.width, stair.height, stair.landing);
  }
  if (stair.type === "inverted-pyramid") {
    return createInvertedPyramidGeometry(stair.width, stair.height, stair.landing);
  }

  const { steps, width, landing, baseY, solidBase } = stair;
  const totalDepth = getStairTotalDepth(stair);
  const rise = steps * STEP_HEIGHT;
  // When solidBase is enabled and staircase starts above ground, extend straight down to y=0
  const bottomY = solidBase && baseY > 0 ? -baseY : 0;

  // Local 2D side profile: x in [0, totalDepth], y in [bottomY, rise]
  // Bottom-front-center sits at local (0, 0, 0) after rotation/translation, climbing along -Z.
  const shape = new THREE.Shape();
  shape.moveTo(0, bottomY);
  shape.lineTo(totalDepth, bottomY);
  shape.lineTo(totalDepth, rise);
  shape.lineTo(steps * STEP_DEPTH, rise);

  for (let i = steps; i >= 1; i--) {
    shape.lineTo((i - 1) * STEP_DEPTH, i * STEP_HEIGHT);
    shape.lineTo((i - 1) * STEP_DEPTH, (i - 1) * STEP_HEIGHT);
  }
  shape.lineTo(0, bottomY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 2,
  });

  // Rotate so profile x -> -z, extrude depth -> +x, then center horizontally on X
  geo.rotateY(Math.PI / 2);
  geo.translate(-width / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

const sharedWindowMat = new THREE.MeshBasicMaterial({
  color: "#ffe07a",
});

const sharedBeaconGeo = new THREE.SphereGeometry(0.085, 12, 10);
const sharedBeaconMat = new THREE.MeshBasicMaterial({
  color: "#ff3b30",
});
const beaconItems = [];
const fireHoleItems = [];
const fireColorDeep = new THREE.Color("#ff5a0e");
const fireColorBright = new THREE.Color("#ffda47");

function buildTopBeacon(item) {
  if (item.tipWhiteLight) return null;
  const rand = createSeededRand((item.windowSeed ?? item.id * 131) + 777);
  const isPyramid = item.type === "pyramid";
  const isTallBlock = item.type === "block" && item.height >= 3.2;
  if (!isPyramid && !isTallBlock) return null;

  // ~45% of pyramids and ~30% of tall blocks get a red rooftop/apex beacon
  const chance = isPyramid ? 0.45 : 0.3;
  if (rand() > chance) return null;

  const group = new THREE.Group();
  group.name = `beacon-${item.id}`;
  group.position.set(0, item.height + 0.08, -item.landing / 2);

  const bulb = new THREE.Mesh(sharedBeaconGeo, sharedBeaconMat);
  group.add(bulb);

  const haloMat = new THREE.SpriteMaterial({
    map: sharedGlowTexture,
    color: "#ff2e22",
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.scale.set(0.95, 0.95, 1);
  group.add(halo);

  beaconItems.push({
    group,
    halo,
    haloMat,
    phase: rand() * Math.PI * 2,
    speed: 1.4 + rand() * 1.4,
  });

  return group;
}

function createSeededRand(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function getBlockWindowSlots(block) {
  const w = block.width;
  const h = block.height;
  const d = block.landing;
  if (h < 1.1 || Math.min(w, d) < 0.7) return [];

  const winW = 0.22;
  const padX = 0.28;
  const padBottom = 0.55;
  const padTop = 0.38;
  const usableH = h - padBottom - padTop;
  if (usableH < 0.25) return [];

  const rowStep = 0.62;
  const rows = Math.max(1, Math.floor(usableH / rowStep) + 1);
  const eps = 0.014;

  // Four vertical faces of the block (local origin at front-bottom-center, extending toward -Z)
  const faces = [
    { span: w, rotY: 0, place: (u, y) => [u, y, eps] },                            // Front (+Z)
    { span: w, rotY: Math.PI, place: (u, y) => [u, y, -d - eps] },                 // Back (-Z)
    { span: d, rotY: Math.PI / 2, place: (u, y) => [w / 2 + eps, y, -d / 2 + u] }, // Right (+X)
    { span: d, rotY: -Math.PI / 2, place: (u, y) => [-w / 2 - eps, y, -d / 2 + u] }, // Left (-X)
  ];

  const cutout = getBlockCutoutRect(block);
  const allSlots = [];
  for (let fi = 0; fi < faces.length; fi++) {
    const face = faces[fi];
    const isFrontOrBack = fi === 0 || fi === 1;
    const usableW = face.span - padX * 2;
    if (usableW < winW) continue;
    const cols = Math.max(1, Math.floor(usableW / 0.48) + 1);
    for (let r = 0; r < rows; r++) {
      const y = rows === 1
        ? padBottom + usableH * 0.5
        : padBottom + (r / (rows - 1)) * usableH;
      for (let c = 0; c < cols; c++) {
        const u = cols === 1 ? 0 : -usableW / 2 + (c / (cols - 1)) * usableW;
        // Skip window slots that fall inside a front/back pass-through cutout
        if (
          isFrontOrBack &&
          cutout &&
          u + 0.14 > cutout.x0 &&
          u - 0.14 < cutout.x1 &&
          y + 0.18 > cutout.y0 &&
          y - 0.18 < cutout.y1
        ) {
          continue;
        }
        allSlots.push({ face, u, y });
      }
    }
  }
  return allSlots;
}

function buildBlockWindows(block) {
  const group = new THREE.Group();
  group.name = `windows-${block.id}`;

  const allSlots = getBlockWindowSlots(block);
  if (allSlots.length === 0) {
    block.maxWindows = 0;
    if (block.windowCount == null) block.windowCount = 0;
    return group;
  }

  const rand = createSeededRand(block.windowSeed ?? block.id * 97 + 13);
  // Shuffle deterministically so scrubbing the Windows slider smoothly turns windows on/off
  for (let i = allSlots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = allSlots[i];
    allSlots[i] = allSlots[j];
    allSlots[j] = tmp;
  }

  block.maxWindows = allSlots.length;
  if (block.windowCount == null) {
    // Initial random style: ~30% none, ~35% just a couple (1–3), ~35% fuller grid
    const styleRoll = rand();
    if (styleRoll < 0.3) {
      block.windowCount = 0;
    } else if (styleRoll < 0.65) {
      block.windowCount = Math.min(allSlots.length, 1 + Math.floor(rand() * 3));
    } else {
      const litChance = 0.22 + rand() * 0.45;
      block.windowCount = Math.max(1, Math.round(allSlots.length * litChance));
    }
  }

  const count = Math.min(allSlots.length, Math.max(0, Math.round(block.windowCount)));
  if (count === 0) return group;

  const winGeo = new THREE.PlaneGeometry(0.22, 0.3);
  for (let i = 0; i < count; i++) {
    const { face, u, y } = allSlots[i];
    const [wx, wy, wz] = face.place(u, y);
    const mesh = new THREE.Mesh(winGeo, sharedWindowMat);
    mesh.position.set(wx, wy, wz);
    mesh.rotation.y = face.rotY;
    group.add(mesh);
  }

  return group;
}

function buildStairPillar(stair) {
  const pillarHeight = getStairTopY(stair) - 0.05;
  if (pillarHeight <= 0.15) return null;
  const pillarSize = Math.min(Math.max(0.42, stair.width * 0.36), 0.72);
  const localZ = -(stair.steps * STEP_DEPTH + stair.landing / 2);
  const geo = new THREE.BoxGeometry(pillarSize, pillarHeight, pillarSize);
  const mesh = new THREE.Mesh(geo, stairMaterialBase);
  mesh.name = `pillar-${stair.id}`;
  // Position relative to stair.mesh (which sits at y = stair.baseY) so bottom rests at y = 0
  mesh.position.set(0, -stair.baseY + pillarHeight / 2, localZ);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const sharedWhiteCornerGeo = new THREE.SphereGeometry(0.065, 12, 12);
const sharedWhiteCornerMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });

function buildInvertedCornerLights(item) {
  if (item.type !== "inverted-pyramid") return null;
  if (getStairTopY(item) < 5.5) return null;

  const rand = createSeededRand((item.windowSeed ?? item.id * 157) + 911);
  // ~65% of higher-up inverted pyramids get four small white corner lights
  if (rand() > 0.65) return null;

  const group = new THREE.Group();
  group.name = `corner-lights-${item.id}`;
  const hw = item.width / 2;
  const d = item.landing;
  const y = item.height + 0.06;
  const corners = [
    [-hw, y, 0],
    [hw, y, 0],
    [hw, y, -d],
    [-hw, y, -d],
  ];

  for (const [cx, cy, cz] of corners) {
    const bulb = new THREE.Mesh(sharedWhiteCornerGeo, sharedWhiteCornerMat);
    bulb.position.set(cx, cy, cz);
    group.add(bulb);

    const haloMat = new THREE.SpriteMaterial({
      map: sharedGlowTexture,
      color: "#ffffff",
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(cx, cy, cz);
    halo.scale.set(0.55, 0.55, 1);
    group.add(halo);
  }

  return group;
}

function buildPyramidTipWhiteLight(item) {
  if (item.type !== "pyramid" || !item.tipWhiteLight) return null;
  const group = new THREE.Group();
  group.name = `corner-lights-${item.id}`;
  const y = item.height + 0.06;
  const z = -item.landing / 2;

  const bulb = new THREE.Mesh(sharedWhiteCornerGeo, sharedWhiteCornerMat);
  bulb.position.set(0, y, z);
  group.add(bulb);

  const haloMat = new THREE.SpriteMaterial({
    map: sharedGlowTexture,
    color: "#ffffff",
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.position.set(0, y, z);
  halo.scale.set(0.68, 0.68, 1);
  group.add(halo);

  return group;
}

function buildInvertedPyramidPillar(item) {
  // Pillar centered on the downward-pointing tip, reaching from y = 0 up into the apex
  const pillarHeight = item.baseY + 0.08;
  if (pillarHeight <= 0.12) return null;
  const pillarSize = Math.min(Math.max(0.38, item.width * 0.22), 0.78);
  const geo = new THREE.BoxGeometry(pillarSize, pillarHeight, pillarSize);
  const mesh = new THREE.Mesh(geo, stairMaterialBase);
  mesh.name = `pillar-${item.id}`;
  // Position relative to item.mesh (which sits at y = item.baseY) so bottom rests at y = 0
  mesh.position.set(0, -item.baseY + pillarHeight / 2, -item.landing / 2);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function rebuildStairMesh(stair) {
  if (stair.mesh) {
    stair.mesh.geometry.dispose();
    // Remove previous window, beacon, hole-extra, and pillar children cleanly before rebuilding
    for (let i = stair.mesh.children.length - 1; i >= 0; i--) {
      const child = stair.mesh.children[i];
      if (
        child.name &&
        (child.name.startsWith("windows-") ||
          child.name.startsWith("beacon-") ||
          child.name.startsWith("hole-extras-") ||
          child.name.startsWith("pillar-") ||
          child.name.startsWith("corner-lights-"))
      ) {
        if (child.name.startsWith("beacon-")) {
          const bIdx = beaconItems.findIndex((b) => b.group === child);
          if (bIdx !== -1) {
            beaconItems[bIdx].haloMat.dispose();
            beaconItems.splice(bIdx, 1);
          }
        }
        if (child.name.startsWith("hole-extras-")) {
          const fIdx = fireHoleItems.findIndex((f) => f.group === child);
          if (fIdx !== -1) {
            fireHoleItems.splice(fIdx, 1);
          }
        }
        child.traverse((node) => {
          if (
            node.isMesh &&
            node.geometry &&
            node.geometry !== sharedBeaconGeo &&
            node.geometry !== sharedWhiteCornerGeo
          ) {
            node.geometry.dispose();
          }
          if (node.isSprite && child.name.startsWith("corner-lights-") && node.material) {
            node.material.dispose();
          }
        });
        stair.mesh.remove(child);
      }
    }
  } else {
    stair.mesh = new THREE.Mesh(new THREE.BufferGeometry(), stairMaterialBase);
    stair.mesh.castShadow = true;
    stair.mesh.receiveShadow = true;
    stair.mesh.userData.stairId = stair.id;
    staircasesRoot.add(stair.mesh);
  }

  const hole = isHoleType(stair.type);
  stair.mesh.geometry = buildStairGeometry(stair);
  stair.mesh.position.set(stair.x, hole ? 0 : stair.baseY, stair.z);
  stair.mesh.rotation.y = THREE.MathUtils.degToRad(stair.rotDeg);
  stair.mesh.renderOrder = hole ? 2 : 0;
  stair.mesh.castShadow = !hole;
  stair.mesh.receiveShadow = true;
  stair.mesh.name = `staircase-${stair.id}`;

  if (hole) {
    stair.mesh.add(buildHoleExtras(stair));
  }

  if (stair.type === "block") {
    stair.mesh.add(buildBlockWindows(stair));
  }

  if (stair.type === "stair" && stair.hasPillar && !stair.solidBase && stair.baseY > 0.05) {
    const pillar = buildStairPillar(stair);
    if (pillar) stair.mesh.add(pillar);
  }

  if (stair.type === "inverted-pyramid" && stair.baseY > 0.05) {
    const pillar = buildInvertedPyramidPillar(stair);
    if (pillar) stair.mesh.add(pillar);
  }

  if (stair.type === "inverted-pyramid") {
    const cornerLights = buildInvertedCornerLights(stair);
    if (cornerLights) stair.mesh.add(cornerLights);
  }

  if (stair.type === "pyramid" && stair.tipWhiteLight) {
    const tipLight = buildPyramidTipWhiteLight(stair);
    if (tipLight) stair.mesh.add(tipLight);
  }

  const beacon = buildTopBeacon(stair);
  if (beacon) {
    stair.mesh.add(beacon);
  }

  if (typeof walkerNavDirty !== "undefined") walkerNavDirty = true;
  updateSelectionVisuals();
}

function setSingleSelection(id) {
  selectedStairIds.clear();
  if (id != null) {
    selectedStairIds.add(id);
    selectedStairId = id;
  } else {
    selectedStairId = null;
  }
}

function toggleSelection(id) {
  if (selectedStairIds.has(id)) {
    selectedStairIds.delete(id);
    if (selectedStairId === id) {
      const remaining = Array.from(selectedStairIds);
      selectedStairId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
    }
  } else {
    selectedStairIds.add(id);
    selectedStairId = id;
  }
}

function getSelectedItems() {
  return staircases.filter((s) => selectedStairIds.has(s.id));
}

function updateSelectionVisuals() {
  for (const stair of staircases) {
    if (!stair.mesh) continue;
    const baseMat = isHoleType(stair.type) ? holeWallMat : stairMaterialBase;
    stair.mesh.material =
      selectedStairIds.has(stair.id) ? stairMaterialSelected : baseMat;
  }
}

function getSelectedStair() {
  return staircases.find((s) => s.id === selectedStairId) || null;
}

function addStaircase(options = {}) {
  const id = nextStairId++;
  const type = options.type || "stair";
  const defaultName =
    type === "block"
      ? `Block ${id}`
      : type === "pyramid"
      ? `Pyramid ${id}`
      : type === "inverted-pyramid"
      ? `Inverted Pyramid ${id}`
      : type === "block-hole"
      ? `Block Hole ${id}`
      : type === "pyramid-hole"
      ? `Pyramid Hole ${id}`
      : `Stair ${id}`;
  const stair = {
    id,
    type,
    name: options.name || defaultName,
    x: options.x ?? 0,
    z: options.z ?? 0,
    baseY: options.baseY ?? 0,
    height: options.height ?? state.newHeight,
    rotDeg: ((options.rotDeg ?? 0) % 360 + 360) % 360,
    steps: options.steps ?? 10,
    width: options.width ?? DEFAULT_STAIR_WIDTH,
    landing:
      options.landing ??
      (type === "block" || type === "pyramid" || type === "inverted-pyramid" || isHoleType(type)
        ? 1.5
        : DEFAULT_STAIR_LANDING),
    solidBase: options.solidBase ?? true,
    hasPillar: Boolean(options.hasPillar),
    tipWhiteLight: Boolean(options.tipWhiteLight),
    flickerFire: Boolean(options.flickerFire),
    windowSeed: options.windowSeed ?? Math.floor(Math.random() * 1000000) + 1,
    windowCount: options.windowCount ?? null,
    glowColor: options.glowColor ?? null,
    hasCutout:
      options.hasCutout ??
      (type === "block" && (options.height ?? state.newHeight) >= 1.8 && Math.random() < 0.35),
    maxWindows: 0,
    mesh: null,
  };
  staircases.push(stair);
  setSingleSelection(stair.id);
  rebuildStairMesh(stair);
  refreshStairUI();
  return stair;
}

function addFromTopOfSelected(turn = "straight") {
  const parent = getSelectedStair();
  if (!parent) {
    addStaircase({
      x: 0,
      z: 2.5,
      baseY: 0,
      rotDeg: 0,
      steps: 10,
      width: DEFAULT_STAIR_WIDTH,
      landing: DEFAULT_STAIR_LANDING,
    });
    return;
  }

  const parentTotalDepth = getStairTotalDepth(parent);
  const landCenterZ =
    parent.type === "block"
      ? -parent.landing / 2
      : -(parent.steps * STEP_DEPTH + parent.landing / 2);
  let localAnchorX = 0;
  let localAnchorZ = -parentTotalDepth;
  let rotOffset = 0;

  if (turn === "left") {
    localAnchorX = -parent.width / 2;
    localAnchorZ = landCenterZ;
    rotOffset = 90;
  } else if (turn === "right") {
    localAnchorX = parent.width / 2;
    localAnchorZ = landCenterZ;
    rotOffset = -90;
  }

  // Transform local anchor to world X/Z using parent's Y rotation
  const rad = THREE.MathUtils.degToRad(parent.rotDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const worldX = parent.x + localAnchorX * cos + localAnchorZ * sin;
  const worldZ = parent.z - localAnchorX * sin + localAnchorZ * cos;

  addStaircase({
    type: "stair",
    x: Number(worldX.toFixed(2)),
    z: Number(worldZ.toFixed(2)),
    baseY: Number(getStairTopY(parent).toFixed(2)),
    rotDeg: parent.rotDeg + rotOffset,
    steps: parent.type === "block" ? 10 : parent.steps,
    width: DEFAULT_STAIR_WIDTH,
    landing: DEFAULT_STAIR_LANDING,
    solidBase: true,
  });
}

function addSolidBlock() {
  const parent = getSelectedStair();
  // Place cleanly beside the selected item (or in an open ground spot if none exists)
  const spot = parent
    ? { x: Number((parent.x + parent.width / 2 + 2.2).toFixed(2)), z: Number(parent.z.toFixed(2)) }
    : findOpenGroundSpot(3.2, 2.0);
  addStaircase({
    type: "block",
    x: spot.x,
    z: spot.z,
    baseY: 0,
    height: Number(state.newHeight.toFixed(2)),
    rotDeg: parent ? parent.rotDeg : 0,
    width: DEFAULT_STAIR_WIDTH,
    landing: 1.5,
  });
}

function findOpenGroundSpot(defaultX = 0, defaultZ = 4.5, width = 2.0, depth = 2.0) {
  // Check default spot first, then spiral outward so newly added items never hide inside
  // the hero monolith or sit on top of a hole/pit footprint.
  const isBlocked = (x, z, minDist = 2.6) => {
    if (staircases.some((s) => !isHoleType(s.type) && Math.hypot(s.x - x, s.z - z) < minDist)) {
      return true;
    }
    return overlapsAnyHole(getCandidateFootprintBox(x, z, width, depth, 0, 0.35));
  };

  if (!isBlocked(defaultX, defaultZ)) {
    return { x: defaultX, z: defaultZ };
  }
  for (let r = 3.5; r <= 24; r += 2.2) {
    const steps = Math.max(12, Math.round(r * 2.5));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const x = Number((Math.cos(a) * r).toFixed(2));
      const z = Number((Math.sin(a) * r).toFixed(2));
      if (!isBlocked(x, z)) {
        return { x, z };
      }
    }
  }
  return { x: defaultX, z: defaultZ };
}

function addGroundStaircase() {
  const spot = findOpenGroundSpot(0, 5.5);
  addStaircase({
    type: "stair",
    x: spot.x,
    z: spot.z,
    baseY: 0,
    rotDeg: 0,
    steps: 10,
    width: DEFAULT_STAIR_WIDTH,
    landing: DEFAULT_STAIR_LANDING,
    solidBase: true,
  });
}

function addPyramid() {
  const parent = getSelectedStair();
  if (!parent || parent.type === "pyramid") {
    const spot = findOpenGroundSpot(3.5, 4.0);
    addStaircase({
      type: "pyramid",
      x: spot.x,
      z: spot.z,
      baseY: 0,
      height: DEFAULT_STAIR_WIDTH,
      rotDeg: 0,
      width: DEFAULT_STAIR_WIDTH,
      landing: DEFAULT_STAIR_WIDTH,
    });
    return;
  }

  // Sit flush on top of either a solid block or a staircase landing
  const localAnchorZ = parent.type === "block" ? 0 : -(parent.steps * STEP_DEPTH);
  const rad = THREE.MathUtils.degToRad(parent.rotDeg);
  const worldX = parent.x + localAnchorZ * Math.sin(rad);
  const worldZ = parent.z + localAnchorZ * Math.cos(rad);
  const width = parent.width;
  const depth = parent.landing;
  const height = Number(Math.max(width, depth).toFixed(2));

  addStaircase({
    type: "pyramid",
    x: Number(worldX.toFixed(2)),
    z: Number(worldZ.toFixed(2)),
    baseY: Number(getStairTopY(parent).toFixed(2)),
    height,
    rotDeg: parent.rotDeg,
    width,
    landing: depth,
  });
}

function deleteSelectedStair() {
  if (selectedStairIds.size === 0) return;
  for (let i = staircases.length - 1; i >= 0; i--) {
    if (selectedStairIds.has(staircases[i].id)) {
      const [removed] = staircases.splice(i, 1);
      if (removed.mesh) {
        staircasesRoot.remove(removed.mesh);
        removed.mesh.geometry.dispose();
      }
    }
  }
  const fallbackId = staircases.length > 0 ? staircases[staircases.length - 1].id : null;
  setSingleSelection(fallbackId);
  updateSelectionVisuals();
  refreshStairUI();
}

function clearAllObjects() {
  while (staircases.length > 0) {
    const s = staircases.pop();
    if (s.mesh) {
      staircasesRoot.remove(s.mesh);
      s.mesh.geometry.dispose();
    }
  }
  nextStairId = 1;
  while (beaconItems.length > 0) {
    beaconItems.pop().haloMat.dispose();
  }
  fireHoleItems.length = 0;
  setSingleSelection(null);
  if (typeof walkerHasSpawned !== "undefined") walkerHasSpawned = false;
}

function clearAllLights() {
  while (pointLights.length > 0) {
    const l = pointLights.pop();
    lightsRoot.remove(l.rig);
    l.bulbMat.dispose();
    l.haloMat.dispose();
    l.ringMat.dispose();
    l.pointLight.dispose();
  }
  nextLightId = 1;
  selectedLightId = null;
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function randInt(min, max) {
  return Math.floor(randRange(min, max + 1));
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function buildWalledParkScene(targetCount) {
  // Dramatic perimeter wall of tall glowing towers & blocks surrounding an inner park of cone trees
  const wallRadius = targetCount > 24 ? 13.5 : 10.5;
  const towerSlots = Math.max(8, Math.min(targetCount, 28));

  for (let i = 0; i < towerSlots && staircases.length < targetCount; i++) {
    const angle = (i / towerSlots) * Math.PI * 2;
    const deg = Math.round(THREE.MathUtils.radToDeg(-angle)) + 90;
    const r = wallRadius + randRange(-0.9, 1.1);
    const w = Number(randRange(2.1, 3.2).toFixed(1));
    const d = Number(randRange(1.8, 2.8).toFixed(1));
    const h = Number(randRange(3.6, 8.8).toFixed(1));
    const bx = Number((Math.cos(angle) * r).toFixed(2));
    const bz = Number((Math.sin(angle) * r).toFixed(2));

    const tower = addStaircase({
      type: "block",
      x: bx,
      z: bz,
      baseY: 0,
      height: h,
      rotDeg: ((deg % 360) + 360) % 360,
      width: w,
      landing: d,
      hasCutout: false,
    });

    if (staircases.length < targetCount && Math.random() < 0.55) {
      setSingleSelection(tower.id);
      addPyramid();
      const pyr = getSelectedStair();
      if (pyr) {
        pyr.height = Number((w * randRange(0.75, 1.55)).toFixed(2));
        rebuildStairMesh(pyr);
      }
    }
  }

  // Add a few inward-facing staircases stepping into the central park
  for (let i = 0; i < 4 && staircases.length < targetCount; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const r = wallRadius - 3.6;
    addStaircase({
      type: "stair",
      x: Number((Math.cos(angle) * r).toFixed(2)),
      z: Number((Math.sin(angle) * r).toFixed(2)),
      baseY: 0,
      rotDeg: ((Math.round(THREE.MathUtils.radToDeg(-angle)) + 270) % 360 + 360) % 360,
      steps: randInt(5, 8),
      width: DEFAULT_STAIR_WIDTH,
      landing: DEFAULT_STAIR_LANDING,
      solidBase: true,
    });
  }

  // Ring of glowing blue holes/pits strictly outside the perimeter wall of buildings
  const outerHoleCount = targetCount > 24 ? 8 : 5;
  const outerHoleRadius = wallRadius + 4.2;
  for (let i = 0; i < outerHoleCount && staircases.length < targetCount; i++) {
    const baseAngle = (i / outerHoleCount) * Math.PI * 2 + Math.PI / outerHoleCount;
    const isLong = i % 2 === 0;
    const holeW = isLong ? Number(randRange(3.2, 4.8).toFixed(1)) : Number(randRange(2.0, 2.8).toFixed(1));
    const holeL = isLong ? Number(randRange(1.6, 2.2).toFixed(1)) : Number(randRange(2.0, 2.8).toFixed(1));
    let chosen = null;
    for (let dr = 0; dr <= 5.0 && !chosen; dr += 1.4) {
      for (const da of [0, 0.14, -0.14, 0.28, -0.28]) {
        const a = baseAngle + da;
        const r = outerHoleRadius + dr;
        const cx = Number((Math.cos(a) * r).toFixed(2));
        const cz = Number((Math.sin(a) * r).toFixed(2));
        const box = getCandidateFootprintBox(cx, cz, holeW, holeL, 0, 0.35);
        // Ensure every corner of the hole stays outside the building wall radius
        const corners = [
          [box.minX, box.minZ],
          [box.maxX, box.minZ],
          [box.minX, box.maxZ],
          [box.maxX, box.maxZ],
        ];
        if (corners.some(([kx, kz]) => Math.hypot(kx, kz) < wallRadius + 1.8)) continue;
        if (!overlapsAnyObject(box)) {
          chosen = { x: cx, z: cz };
          break;
        }
      }
    }
    if (!chosen) continue;
    const holeColor = HOLE_GLOW_PALETTE[i % HOLE_GLOW_PALETTE.length];
    addStaircase({
      type: i % 3 === 0 ? "pyramid-hole" : "block-hole",
      x: chosen.x,
      z: chosen.z,
      baseY: 0,
      height: Number(randRange(3.0, 4.8).toFixed(1)),
      rotDeg: 0,
      width: holeW,
      landing: holeL,
      glowColor: holeColor,
    });
  }

  // Fill remaining count with small park plinths & pyramids outside the inner grove center
  let safety = 0;
  while (staircases.length < targetCount && safety < 200) {
    safety++;
    const angle = randRange(0, Math.PI * 2);
    const r = wallRadius + randRange(3.2, 7.2);
    const w = Number(randRange(1.2, 2.2).toFixed(1));
    const px = Number((Math.cos(angle) * r).toFixed(2));
    const pz = Number((Math.sin(angle) * r).toFixed(2));
    const rotDeg = pickRandom([0, 90, 180, 270]);
    if (overlapsAnyHole(getCandidateFootprintBox(px, pz, w, w, rotDeg, 0.35))) continue;
    addStaircase({
      type: Math.random() < 0.65 ? "block" : "pyramid",
      x: px,
      z: pz,
      baseY: 0,
      height: Number(randRange(1.6, 5.2).toFixed(1)),
      rotDeg,
      width: w,
      landing: w,
    });
  }

  // Warm central park canopy lighting + cool outer tower lights
  addPointLight({ x: 0, y: 5.5, z: 0, color: "#ffe2ad", intensity: 85, distance: 45, hover: true, castShadows: true });
  addPointLight({ x: wallRadius * 0.65, y: 9.5, z: -wallRadius * 0.5, color: "#8ec5ff", intensity: 65, distance: 55, hover: true, castShadows: true });
  addPointLight({ x: -wallRadius * 0.65, y: 8.5, z: wallRadius * 0.5, color: "#ffc285", intensity: 60, distance: 55, hover: true, castShadows: false });

  // Place a lush grove of pine-cone trees right inside the walled courtyard!
  const parkGroup = new THREE.Group();
  parkGroup.name = "walled-park-trees";
  const treeCount = 72;
  const coneGeo = new THREE.ConeGeometry(1, 1, 7);
  coneGeo.translate(0, 0.5, 0);
  const coneMat = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    roughness: 0.9,
    metalness: 0.04,
    flatShading: true,
  });
  const inst = new THREE.InstancedMesh(coneGeo, coneMat, treeCount);
  inst.castShadow = true;
  inst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const parkPalette = ["#214237", "#2b5245", "#1c382f", "#2f574b", "#26493e"];
  let placed = 0;
  for (let attempt = 0; attempt < 500 && placed < treeCount; attempt++) {
    const a = randRange(0, Math.PI * 2);
    const r = Math.sqrt(Math.random()) * (wallRadius - 2.6);
    const tx = Math.cos(a) * r;
    const tz = Math.sin(a) * r;
    const foot = { minX: tx - 0.85, maxX: tx + 0.85, minZ: tz - 0.85, maxZ: tz + 0.85 };
    if (overlapsAnyObject(foot)) continue;
    const h = randRange(1.8, 5.2);
    const rad = h * randRange(0.17, 0.27);
    dummy.position.set(tx, 0, tz);
    dummy.rotation.set(0, randRange(0, Math.PI * 2), 0);
    dummy.scale.set(rad, h, rad);
    dummy.updateMatrix();
    inst.setMatrixAt(placed, dummy.matrix);
    color.set(pickRandom(parkPalette)).multiplyScalar(0.85 + Math.random() * 0.35);
    inst.setColorAt(placed, color);
    placed++;
  }
  inst.count = placed;
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  parkGroup.add(inst);

  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();
  camera.position.set(wallRadius * 1.45, 11.5, wallRadius * 1.45);
  controls.target.set(0, 2.2, 0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  forestGroup.add(parkGroup);
  startShowcaseCycle();
}

function buildCeremonialPitsScene(targetCount) {
  // Symmetrical ceremonial avenue leading to a grand central pyramid temple,
  // flanked by twin arrays of deep crimson-lit red holes/pits.
  const templeBase = addStaircase({
    type: "block",
    x: 0,
    z: -10.5,
    baseY: 0,
    height: 4.2,
    rotDeg: 0,
    width: 5.2,
    landing: 4.2,
    hasCutout: true,
    windowCount: 0,
  });
  if (staircases.length < targetCount) {
    setSingleSelection(templeBase.id);
    addPyramid();
    const pyr = getSelectedStair();
    if (pyr) {
      pyr.height = 4.6;
      rebuildStairMesh(pyr);
    }
  }

  // Twin grand staircases rising symmetrically beside the temple approach
  for (const side of [-1, 1]) {
    if (staircases.length >= targetCount) break;
    addStaircase({
      type: "stair",
      x: side * 4.2,
      z: -2.0,
      baseY: 0,
      rotDeg: 0,
      steps: 10,
      width: 1.8,
      landing: 1.4,
      solidBase: true,
    });
  }

  // Array of deep glowing RED ceremonial pits along both sides of the central avenue
  const pitRows = Math.min(5, Math.max(2, Math.floor((targetCount - staircases.length) / 3)));
  for (let r = 0; r < pitRows; r++) {
    const zPos = -5.5 + r * 3.8;
    for (const side of [-1, 1]) {
      if (staircases.length >= targetCount) break;
      const holeType = r % 2 === 0 ? "pyramid-hole" : "block-hole";
      addStaircase({
        type: holeType,
        x: side * 2.35,
        z: zPos,
        baseY: 0,
        height: 3.6 + (r % 2) * 1.1,
        rotDeg: 0,
        width: 1.9,
        landing: 1.9,
        glowColor: "#ff2a2a",
      });
    }
  }

  // Flank the outer avenue with symmetrical obelisk monolith pillars & pyramids
  for (let r = 0; r < pitRows + 1 && staircases.length < targetCount; r++) {
    const zPos = -7.5 + r * 4.2;
    for (const side of [-1, 1]) {
      if (staircases.length >= targetCount) break;
      const pillar = addStaircase({
        type: "block",
        x: side * 7.2,
        z: zPos,
        baseY: 0,
        height: Number((3.4 + (r % 3) * 1.4).toFixed(1)),
        rotDeg: 0,
        width: 1.4,
        landing: 1.4,
        windowCount: 0,
      });
      if (staircases.length < targetCount && r % 2 === 0) {
        setSingleSelection(pillar.id);
        addPyramid();
        const pyr = getSelectedStair();
        if (pyr) {
          pyr.height = 1.9;
          rebuildStairMesh(pyr);
        }
      }
    }
  }

  // Top up any remaining objects symmetrically around the rear plaza, never over pits/holes
  let safety = 0;
  while (staircases.length < targetCount && safety < 200) {
    safety++;
    const side = staircases.length % 2 === 0 ? 1 : -1;
    const angle = randRange(0, Math.PI);
    const dist = randRange(10.5, 16.5);
    const ox = Number((side * Math.abs(Math.cos(angle) * dist)).toFixed(2));
    const oz = Number((Math.sin(angle) * dist - 4.0).toFixed(2));
    const w = Number(randRange(1.2, 2.2).toFixed(1));
    const d = Number(randRange(1.2, 2.2).toFixed(1));
    if (overlapsAnyHole(getCandidateFootprintBox(ox, oz, w, d, 0, 0.35))) continue;
    addStaircase({
      type: Math.random() < 0.55 ? "block" : "pyramid",
      x: ox,
      z: oz,
      baseY: 0,
      height: Number(randRange(1.8, 5.2).toFixed(1)),
      rotDeg: 0,
      width: w,
      landing: d,
    });
  }

  addPointLight({ x: 0, y: 10.5, z: -12.0, color: "#ff5c4d", intensity: 110, distance: 55, hover: true, castShadows: true });
  addPointLight({ x: 0, y: 6.5, z: 3.0, color: "#ffb8a8", intensity: 65, distance: 50, hover: true, castShadows: true });
  addPointLight({ x: 0, y: 4.5, z: -4.0, color: "#ff332b", intensity: 45, distance: 35, hover: true, castShadows: false });

  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();
  camera.position.set(13.5, 9.2, 18.5);
  controls.target.set(0, 1.8, -5.0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  startShowcaseCycle();
}

function buildBluePoolScene(targetCount) {
  // Long rectangular glowing blue reflecting pool in the center of the courtyard,
  // framed by an orthogonal grid of towers, windows, and descending staircases.
  const poolW = targetCount > 24 ? 8.0 : 6.0;
  const poolL = targetCount > 24 ? 20.0 : 14.0;
  const halfW = poolW / 2;
  const halfL = poolL / 2;
  const poolSize = Math.max(poolW, poolL);

  addStaircase({
    type: "block-hole",
    x: 0,
    z: halfL,
    baseY: 0,
    height: 4.8,
    rotDeg: 0,
    width: poolW,
    landing: poolL,
    glowColor: "#24a8ff",
  });

  // Ring of 4 staircases descending toward the blue pool rim from each cardinal side
  const stairOffsetX = halfW + 1.1;
  const stairOffsetZ = halfL + 1.1;
  const stairSpecs = [
    { x: 0, z: stairOffsetZ + 4.0, rot: 180 },
    { x: 0, z: -(stairOffsetZ + 4.0), rot: 0 },
    { x: stairOffsetX + 4.0, z: 0, rot: 90 },
    { x: -(stairOffsetX + 4.0), z: 0, rot: 270 },
  ];
  for (const sp of stairSpecs) {
    if (staircases.length >= targetCount) break;
    addStaircase({
      type: "stair",
      x: Number(sp.x.toFixed(2)),
      z: Number(sp.z.toFixed(2)),
      baseY: 0,
      rotDeg: sp.rot,
      steps: 8,
      width: 2.0,
      landing: 1.2,
      solidBase: true,
    });
  }

  // Orthogonal grid of glowing courtyard towers & monoliths framing the rectangular pool.
  // Inner and outer perimeter grid slots align neatly along X and Z, leaving the cardinal
  // staircase axes clear around x = 0 and z = 0.
  const gridStep = poolL > 16 ? 4.4 : 3.8;
  const innerX = halfW + 4.2;
  const innerZ = halfL + 4.2;
  const outerOffsetX = innerX + gridStep;
  const outerOffsetZ = innerZ + gridStep;
  const maxGx = Math.max(2, Math.floor(outerOffsetX / gridStep));
  const maxGz = Math.max(3, Math.floor(outerOffsetZ / gridStep));

  const gridSlots = [];
  for (let gx = -maxGx; gx <= maxGx; gx++) {
    for (let gz = -maxGz; gz <= maxGz; gz++) {
      const cx = Number((gx * gridStep).toFixed(2));
      const cz = Number((gz * gridStep).toFixed(2));
      const ax = Math.abs(cx);
      const az = Math.abs(cz);
      // Skip cells inside or too close to the rectangular pool
      if (ax < innerX - 1.2 && az < innerZ - 1.2) continue;
      // Keep the four cardinal staircase approaches clear
      if (ax < 2.2 || az < 2.2) continue;
      const distFromEdge = Math.max(ax - innerX, az - innerZ);
      gridSlots.push({ cx, cz, distFromEdge });
    }
  }
  // Place inner grid rows first, with slight deterministic variation inside each tier
  gridSlots.sort((a, b) => a.distFromEdge - b.distFromEdge || Math.random() - 0.5);

  for (let i = 0; i < gridSlots.length && staircases.length < targetCount; i++) {
    const { cx, cz, distFromEdge } = gridSlots[i];
    const isInner = distFromEdge <= 1.2;
    const w = Number(randRange(isInner ? 2.0 : 1.5, isInner ? 2.8 : 2.3).toFixed(1));
    const d = Number(randRange(isInner ? 1.8 : 1.5, isInner ? 2.6 : 2.2).toFixed(1));
    const h = Number(randRange(isInner ? 3.2 : 2.0, isInner ? 7.8 : 5.8).toFixed(1));
    // Face orthogonally toward the rectangular pool courtyard
    const rotDeg =
      Math.abs(cx) > halfW && Math.abs(cz) < halfL
        ? cx > 0
          ? 90
          : 270
        : cz > 0
        ? 0
        : 180;
    const zAnchor = Number((cz + d / 2).toFixed(2));
    const box = getCandidateFootprintBox(cx, zAnchor, w, d, rotDeg, 0.35);
    if (overlapsAnyHole(box, 0.45)) continue;

    const tower = addStaircase({
      type: "block",
      x: cx,
      z: zAnchor,
      baseY: 0,
      height: h,
      rotDeg,
      width: w,
      landing: d,
      hasCutout: isInner && i % 3 === 0,
    });

    if (staircases.length < targetCount && Math.random() < (isInner ? 0.6 : 0.45)) {
      setSingleSelection(tower.id);
      addPyramid();
      const pyr = getSelectedStair();
      if (pyr) {
        pyr.height = Number((w * randRange(0.8, 1.4)).toFixed(2));
        rebuildStairMesh(pyr);
      }
    }
  }

  // If count still remains, extend outward along the same orthogonal grid
  let extra = 1;
  while (staircases.length < targetCount && extra <= 3) {
    const rx = maxGx + extra;
    const rz = maxGz + extra;
    for (let gx = -rx; gx <= rx && staircases.length < targetCount; gx++) {
      for (let gz = -rz; gz <= rz && staircases.length < targetCount; gz++) {
        if (Math.abs(gx) !== rx && Math.abs(gz) !== rz) continue;
        const cx = Number((gx * gridStep).toFixed(2));
        const cz = Number((gz * gridStep).toFixed(2));
        if (Math.abs(cx) < 2.2 || Math.abs(cz) < 2.2) continue;
        const w = Number(randRange(1.4, 2.2).toFixed(1));
        const rotDeg = pickRandom([0, 90, 180, 270]);
        const zAnchor = Number((cz + w / 2).toFixed(2));
        if (overlapsAnyHole(getCandidateFootprintBox(cx, zAnchor, w, w, rotDeg, 0.5))) continue;
        addStaircase({
          type: Math.random() < 0.7 ? "block" : "pyramid",
          x: cx,
          z: zAnchor,
          baseY: 0,
          height: Number(randRange(1.8, 5.4).toFixed(1)),
          rotDeg,
          width: w,
          landing: w,
        });
      }
    }
    extra++;
  }

  const ringRadius = Math.max(innerX, innerZ);
  addPointLight({ x: 0, y: 7.5, z: 0, color: "#6ad2ff", intensity: 115, distance: 60, hover: true, castShadows: true });
  addPointLight({ x: ringRadius * 0.8, y: 9.0, z: ringRadius * 0.6, color: "#ffe2b0", intensity: 65, distance: 55, hover: true, castShadows: true });
  addPointLight({ x: -ringRadius * 0.7, y: 6.5, z: -ringRadius * 0.7, color: "#9ec4ff", intensity: 60, distance: 50, hover: true, castShadows: false });

  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();
  camera.position.set(poolSize * 1.45, 11.8, poolSize * 1.45);
  controls.target.set(0, 0.5, 0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  startShowcaseCycle();
}

function buildStairCitadelScene(targetCount) {
  // Mostly stairs-based vertical world: branching, turning staircases at many height
  // levels weaving around a modest central platform with a few accent towers & pyramids.
  const hubW = 3.2;
  const hubH = Number(randRange(1.4, 2.2).toFixed(1));
  const hub = addStaircase({
    type: "block",
    x: 0,
    z: hubW / 2,
    baseY: 0,
    height: hubH,
    rotDeg: 0,
    width: hubW,
    landing: hubW,
    hasCutout: true,
    windowCount: 0,
  });

  // 4 cardinal staircase ribbons spiraling upward & branching outward from the ground
  const branchAngles = [0, 90, 180, 270];
  const tips = [];
  for (let b = 0; b < branchAngles.length && staircases.length < targetCount; b++) {
    const angle = branchAngles[b];
    const rad = THREE.MathUtils.degToRad(angle);
    const startDist = hubW / 2 + randRange(1.6, 3.6);
    let current = addStaircase({
      type: "stair",
      x: Number((-Math.sin(rad) * startDist + randRange(-0.8, 0.8)).toFixed(2)),
      z: Number((Math.cos(rad) * startDist + randRange(-0.8, 0.8)).toFixed(2)),
      baseY: 0,
      rotDeg: angle,
      steps: randInt(5, 9),
      width: Number(randRange(1.3, 1.9).toFixed(1)),
      landing: Number(randRange(0.9, 1.4).toFixed(1)),
      solidBase: b % 2 === 0,
    });

    const segments = randInt(3, 5);
    for (let seg = 0; seg < segments && staircases.length < targetCount; seg++) {
      setSingleSelection(current.id);
      const turn = seg === 0 ? "straight" : pickRandom(["left", "right", "straight"]);
      addFromTopOfSelected(turn);
      current = getSelectedStair();
      if (!current) break;
      current.steps = randInt(4, 8);
      current.width = Number(randRange(1.2, 1.8).toFixed(1));
      current.landing = Number(randRange(0.9, 1.5).toFixed(1));
      // Mix solid piers with pillar-supported upper flights so nothing floats ungrounded
      current.solidBase = seg < 1 ? Math.random() < 0.65 : Math.random() < 0.2;
      current.hasPillar = !current.solidBase;
      if (getStairTopY(current) > 12.5) {
        current.steps = 3;
      }
      rebuildStairMesh(current);
      if (seg >= 1) tips.push(current);
    }

    // Crown occasional upper landings with a pyramid
    if (current && staircases.length < targetCount && Math.random() < 0.65) {
      setSingleSelection(current.id);
      addPyramid();
      const pyr = getSelectedStair();
      if (pyr) {
        pyr.height = Number(randRange(1.4, 2.8).toFixed(2));
        rebuildStairMesh(pyr);
      }
    }
  }

  // Secondary elevated staircases branching off mid-level landings
  for (let i = 0; i < tips.length && staircases.length < targetCount; i++) {
    if (Math.random() < 0.55) continue;
    const tip = tips[i];
    if (getStairTopY(tip) > 10.5) continue;
    setSingleSelection(tip.id);
    addFromTopOfSelected(pickRandom(["left", "right"]));
    const branch = getSelectedStair();
    if (!branch) continue;
    branch.steps = randInt(3, 6);
    branch.width = Number(randRange(1.1, 1.6).toFixed(1));
    branch.landing = Number(randRange(0.8, 1.3).toFixed(1));
    branch.solidBase = false;
    branch.hasPillar = true;
    rebuildStairMesh(branch);
  }

  // Fill remaining count mostly with standalone staircases at varied base heights,
  // plus a few accent towers/pyramids to anchor the silhouette.
  let safety = 0;
  while (staircases.length < targetCount && safety < 240) {
    safety++;
    const angle = randRange(0, Math.PI * 2);
    const radius = randRange(4.0, 17.5);
    const sx = Number((Math.cos(angle) * radius).toFixed(2));
    const sz = Number((Math.sin(angle) * radius).toFixed(2));
    const rotDeg = pickRandom([0, 90, 180, 270]);
    const roll = Math.random();

    if (roll < 0.72) {
      // Varied height levels: every elevated flight grounded by either solid walls or a pillar
      const steps = randInt(4, 10);
      const width = Number(randRange(1.1, 1.9).toFixed(1));
      const landing = Number(randRange(0.8, 1.5).toFixed(1));
      const level = pickRandom([0, 0, 1.1, 2.2, 3.6, 5.0, 6.4]);
      const useSolid = level === 0 ? Math.random() < 0.55 : Math.random() < 0.35;
      const stair = addStaircase({
        type: "stair",
        x: sx,
        z: sz,
        baseY: level,
        rotDeg,
        steps,
        width,
        landing,
        solidBase: useSolid,
        hasPillar: !useSolid && level > 0,
      });

      // Occasionally chain a second turn right off this staircase
      if (staircases.length < targetCount && level < 5.5 && Math.random() < 0.45) {
        setSingleSelection(stair.id);
        addFromTopOfSelected(pickRandom(["left", "right", "straight"]));
        const next = getSelectedStair();
        if (next) {
          next.steps = randInt(3, 7);
          next.width = width;
          next.solidBase = Math.random() < 0.18;
          next.hasPillar = !next.solidBase;
          rebuildStairMesh(next);
        }
      }
    } else if (roll < 0.9) {
      const w = Number(randRange(1.2, 2.1).toFixed(1));
      const h = Number(randRange(2.4, 7.2).toFixed(1));
      const tower = addStaircase({
        type: "block",
        x: sx,
        z: sz,
        baseY: 0,
        height: h,
        rotDeg,
        width: w,
        landing: w,
      });
      if (staircases.length < targetCount && Math.random() < 0.75) {
        setSingleSelection(tower.id);
        addPyramid();
        const pyr = getSelectedStair();
        if (pyr) {
          pyr.height = Number((w * randRange(0.85, 1.5)).toFixed(2));
          rebuildStairMesh(pyr);
        }
      }
    } else {
      const size = Number(randRange(1.3, 2.4).toFixed(1));
      addStaircase({
        type: "pyramid",
        x: sx,
        z: sz,
        baseY: 0,
        height: Number((size * randRange(0.9, 1.7)).toFixed(2)),
        rotDeg,
        width: size,
        landing: size,
      });
    }
  }

  // Optional subtle pyramid on the central hub if room remains
  if (staircases.length < targetCount) {
    setSingleSelection(hub.id);
    addPyramid();
  }

  // Multi-elevation lighting so low, mid, and high stair flights all catch crisp shadows
  addPointLight({ x: 0, y: 12.5, z: 0, color: "#ffdcb0", intensity: 115, distance: 65, hover: true, castShadows: true });
  addPointLight({ x: 9.5, y: 7.5, z: -8.0, color: "#8ac8ff", intensity: 85, distance: 60, hover: true, castShadows: true });
  addPointLight({ x: -8.5, y: 4.5, z: 9.0, color: "#c9b5ff", intensity: 70, distance: 55, hover: true, castShadows: false });

  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();
  camera.position.set(20.5, 13.5, 22.0);
  controls.target.set(0, 3.8, 0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  startShowcaseCycle();
}

function buildStepTerraceScene(targetCount) {
  // Symmetrical terraced staircase amphitheater: stepped tiers of wide stairs
  // converging toward a central pyramid-crowned podium, flanked by elevated walkways.
  const podiumW = 3.4;
  const podiumH = 2.8;
  const podium = addStaircase({
    type: "block",
    x: 0,
    z: podiumW / 2,
    baseY: 0,
    height: podiumH,
    rotDeg: 0,
    width: podiumW,
    landing: podiumW,
    hasCutout: false,
    windowCount: 0,
  });
  if (staircases.length < targetCount) {
    setSingleSelection(podium.id);
    addPyramid();
    const pyr = getSelectedStair();
    if (pyr) {
      pyr.height = 3.2;
      rebuildStairMesh(pyr);
    }
  }

  // Concentric stepped rings of staircases radiating outward at increasing base heights
  const rings = [
    { count: 4, radius: 4.6, baseY: 0, steps: 7, width: 2.2, solid: true },
    { count: 6, radius: 8.6, baseY: 1.4, steps: 6, width: 1.8, solid: true },
    { count: 8, radius: 13.0, baseY: 2.8, steps: 6, width: 1.6, solid: false },
  ];

  for (let ri = 0; ri < rings.length && staircases.length < targetCount; ri++) {
    const ring = rings[ri];
    for (let i = 0; i < ring.count && staircases.length < targetCount; i++) {
      const angleDeg = (i / ring.count) * 360 + (ri % 2 === 1 ? 30 : 0);
      const rad = THREE.MathUtils.degToRad(angleDeg);
      const sx = Number((Math.sin(rad) * ring.radius).toFixed(2));
      const sz = Number((Math.cos(rad) * ring.radius).toFixed(2));
      // Alternate facing inward toward the spire and tangential for a rhythmic zigzag
      const facing = i % 2 === 0 ? Math.round(angleDeg / 90) * 90 : (Math.round(angleDeg / 90) * 90 + 90) % 360;

      const flight = addStaircase({
        type: "stair",
        x: sx,
        z: sz,
        baseY: ring.baseY,
        rotDeg: facing % 360,
        steps: ring.steps,
        width: ring.width,
        landing: 1.1,
        solidBase: ring.solid,
        hasPillar: !ring.solid,
      });

      // Chain short zigzag return flights off alternating stairs, grounded by a support pillar
      if (staircases.length < targetCount && ri < 2 && i % 2 === 0) {
        setSingleSelection(flight.id);
        addFromTopOfSelected(i % 4 === 0 ? "left" : "right");
        const ret = getSelectedStair();
        if (ret) {
          ret.steps = randInt(4, 6);
          ret.width = Math.max(1.2, ring.width - 0.3);
          ret.solidBase = false;
          ret.hasPillar = true;
          rebuildStairMesh(ret);
        }
      }
    }
  }

  // Add 2–4 clean glowing accent pits in open ground pockets away from stairs
  const pitCount = Math.min(4, Math.max(1, targetCount - staircases.length));
  for (let i = 0; i < pitCount && staircases.length < targetCount; i++) {
    const a = (i / pitCount) * Math.PI * 2 + Math.PI / 4;
    const spot = findNonOverlappingHoleSpot(2.0, 2.0, Math.cos(a) * 6.5, Math.sin(a) * 6.5);
    addStaircase({
      type: i % 2 === 0 ? "pyramid-hole" : "block-hole",
      x: spot.x,
      z: spot.z,
      baseY: 0,
      height: 3.4,
      rotDeg: 0,
      width: 2.0,
      landing: 2.0,
    });
  }

  // Top up any remaining count with elevated staircases and slender corner obelisks
  let safety = 0;
  while (staircases.length < targetCount && safety < 200) {
    safety++;
    const a = randRange(0, Math.PI * 2);
    const r = randRange(5.0, 17.0);
    const ox = Number((Math.cos(a) * r).toFixed(2));
    const oz = Number((Math.sin(a) * r).toFixed(2));
    const rotDeg = pickRandom([0, 90, 180, 270]);
    if (Math.random() < 0.78) {
      const steps = randInt(4, 8);
      const stairDepth = steps * STEP_DEPTH + 1.0;
      if (overlapsAnyHole(getCandidateFootprintBox(ox, oz, 1.5, stairDepth, rotDeg, 0.35))) continue;
      addStaircase({
        type: "stair",
        x: ox,
        z: oz,
        baseY: pickRandom([0, 1.2, 2.4, 3.8]),
        rotDeg,
        steps,
        width: 1.5,
        landing: 1.0,
        solidBase: Math.random() < 0.35,
        hasPillar: true,
      });
    } else {
      const w = Number(randRange(1.1, 1.8).toFixed(1));
      if (overlapsAnyHole(getCandidateFootprintBox(ox, oz, w, w, rotDeg, 0.35))) continue;
      addStaircase({
        type: "block",
        x: ox,
        z: oz,
        baseY: 0,
        height: Number(randRange(3.2, 7.6).toFixed(1)),
        rotDeg,
        width: w,
        landing: w,
      });
    }
  }

  addPointLight({ x: 0, y: 11.5, z: 0, color: "#fff0d0", intensity: 115, distance: 65, hover: true, castShadows: true });
  addPointLight({ x: -11.0, y: 8.5, z: -7.5, color: "#79c8ff", intensity: 85, distance: 60, hover: true, castShadows: true });
  addPointLight({ x: 10.5, y: 6.5, z: 9.0, color: "#ffbd88", intensity: 70, distance: 55, hover: true, castShadows: false });

  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();
  camera.position.set(19.5, 12.8, 21.0);
  controls.target.set(0, 2.8, 0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  startShowcaseCycle();
}

function buildInvertedSpiresScene(targetCount) {
  // Monumental sculpture plaza featuring inverted pyramids perched on central pillars
  // beneath their tips, paired with solid staircases spanning multiple height ranges.
  const heroW = 4.6;
  function tryAttachSolidStairToInvertedPyramid(pyr, preferAngles = [0, 90, 180, 270], stairWidth = 1.7) {
    if (staircases.length >= targetCount) return null;
    const cx = pyr.x;
    const cz = pyr.z - pyr.landing / 2;
    const hw = pyr.width / 2;
    const hl = pyr.landing / 2;
    const topY = getStairTopY(pyr);
    const steps = Math.max(4, Math.min(28, Math.round(topY / STEP_HEIGHT)));
    const baseY = Number(Math.max(0, topY - steps * STEP_HEIGHT).toFixed(2));
    const landing = 1.1;
    const totalDepth = steps * STEP_DEPTH + landing;

    for (const rotDeg of preferAngles) {
      let sx = cx;
      let sz = cz;
      if (rotDeg === 0) {
        sz = cz + hl + totalDepth;
      } else if (rotDeg === 180) {
        sz = cz - hl - totalDepth;
      } else if (rotDeg === 90) {
        sx = cx + hw + totalDepth;
      } else {
        sx = cx - hw - totalDepth;
      }
      sx = Number(sx.toFixed(2));
      sz = Number(sz.toFixed(2));
      const box = getCandidateFootprintBox(sx, sz, stairWidth, totalDepth, rotDeg, 0.25);
      const hitsOther = staircases.some(
        (s) => s.id !== pyr.id && boxesOverlapXZ(box, getItemFootprintBox(s, 0.2))
      );
      if (hitsOther) continue;

      return addStaircase({
        type: "stair",
        x: sx,
        z: sz,
        baseY,
        rotDeg,
        steps,
        width: stairWidth,
        landing,
        solidBase: true,
      });
    }
    return null;
  }

  // Hero central inverted pyramid
  const heroPyr = addStaircase({
    type: "inverted-pyramid",
    x: 0,
    z: heroW / 2,
    baseY: 2.8,
    height: 4.2,
    rotDeg: 0,
    width: heroW,
    landing: heroW,
  });

  // A trio of very tall sentinel towers with glowing windows and pyramid tops anchoring the skyline
  const sentinelSpecs = [
    { x: -11.5, z: -10.5, w: 2.6, h: 13.8, pyrH: 3.4 },
    { x: 12.2, z: -9.8, w: 2.4, h: 12.4, pyrH: 3.0 },
    { x: -1.8, z: -15.2, w: 2.2, h: 11.2, pyrH: 2.8 },
  ];
  for (const spec of sentinelSpecs) {
    if (staircases.length >= targetCount) break;
    const tower = addStaircase({
      type: "block",
      x: spec.x,
      z: spec.z,
      baseY: 0,
      height: spec.h,
      rotDeg: 0,
      width: spec.w,
      landing: spec.w,
      windowCount: randInt(14, 24),
    });
    if (staircases.length < targetCount) {
      setSingleSelection(tower.id);
      addPyramid();
      const pyr = getSelectedStair();
      if (pyr) {
        pyr.height = spec.pyrH;
        rebuildStairMesh(pyr);
      }
    }
  }

  // Solid grand staircases climbing flush all the way up to the top of the central inverted pyramid
  tryAttachSolidStairToInvertedPyramid(heroPyr, [0], 2.0);
  tryAttachSolidStairToInvertedPyramid(heroPyr, [90], 1.8);
  tryAttachSolidStairToInvertedPyramid(heroPyr, [270], 1.8);

  // Scatter inverted pyramids on varied pillar heights, attaching solid staircases up to their tops
  let safety = 0;
  while (staircases.length < targetCount && safety < 240) {
    safety++;
    const angle = randRange(0, Math.PI * 2);
    const radius = randRange(5.0, 18.0);
    const px = Number((Math.cos(angle) * radius).toFixed(2));
    const pz = Number((Math.sin(angle) * radius).toFixed(2));
    const rotDeg = pickRandom([0, 90, 180, 270]);
    const roll = Math.random();

    if (roll < 0.56) {
      // Inverted pyramid balanced on a pillar centered under its downward tip
      const size = Number(randRange(1.8, 3.8).toFixed(1));
      const height = Number((size * randRange(0.75, 1.3)).toFixed(1));
      const pillarH = Number(randRange(1.2, 5.2).toFixed(1));
      const box = getCandidateFootprintBox(px, pz, size, size, rotDeg, 0.55);
      if (overlapsAnyObject(box)) continue;
      const inv = addStaircase({
        type: "inverted-pyramid",
        x: px,
        z: pz,
        baseY: pillarH,
        height,
        rotDeg,
        width: size,
        landing: size,
      });
      // Attach a solid staircase leading straight up to the top edge of this inverted pyramid
      if (staircases.length < targetCount && Math.random() < 0.72) {
        const shuffledAngles = [0, 90, 180, 270].sort(() => Math.random() - 0.5);
        tryAttachSolidStairToInvertedPyramid(inv, shuffledAngles, Number(randRange(1.3, 1.8).toFixed(1)));
      }
    } else if (roll < 0.92) {
      // Solid staircases spanning low, medium, and tall height ranges
      const tier = pickRandom([
        { steps: randInt(3, 6), baseY: 0 },
        { steps: randInt(7, 11), baseY: 0 },
        { steps: randInt(12, 16), baseY: 0 },
        { steps: randInt(5, 9), baseY: Number(randRange(1.2, 3.2).toFixed(1)) },
      ]);
      const width = Number(randRange(1.3, 2.2).toFixed(1));
      const landing = Number(randRange(0.9, 1.5).toFixed(1));
      const stairDepth = tier.steps * STEP_DEPTH + landing;
      const box = getCandidateFootprintBox(px, pz, width, stairDepth, rotDeg, 0.45);
      if (overlapsAnyObject(box)) continue;
      addStaircase({
        type: "stair",
        x: px,
        z: pz,
        baseY: tier.baseY,
        rotDeg,
        steps: tier.steps,
        width,
        landing,
        solidBase: true,
      });
    } else {
      // Occasional tall slender monolith plinth for vertical contrast
      const w = Number(randRange(1.1, 1.8).toFixed(1));
      const box = getCandidateFootprintBox(px, pz, w, w, rotDeg, 0.45);
      if (overlapsAnyObject(box)) continue;
      addStaircase({
        type: "block",
        x: px,
        z: pz,
        baseY: 0,
        height: Number(randRange(3.2, 7.8).toFixed(1)),
        rotDeg,
        width: w,
        landing: w,
      });
    }
  }

  // Dramatic warm gold & cool cyan cross-lighting to accentuate inverted triangular faces
  addPointLight({ x: 0, y: 12.5, z: 0, color: "#ffe2b0", intensity: 120, distance: 65, hover: true, castShadows: true });
  addPointLight({ x: 11.5, y: 6.5, z: 8.5, color: "#78c8ff", intensity: 85, distance: 60, hover: true, castShadows: true });
  addPointLight({ x: -10.5, y: 4.5, z: -9.5, color: "#ffb08c", intensity: 75, distance: 55, hover: true, castShadows: false });

  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();
  camera.position.set(19.5, 11.8, 22.0);
  controls.target.set(0, 3.2, 0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  startShowcaseCycle();
}

function buildPyramidDualityScene(targetCount) {
  // Surreal pairing of upright pyramids and pillar-supported inverted pyramids of
  // varied widths, lengths, and heights. Taller upright pyramids carry a crisp white tip light.
  addStaircase({
    type: "pyramid",
    x: -4.2,
    z: 2.2,
    baseY: 0,
    height: 8.6,
    rotDeg: 0,
    width: 4.4,
    landing: 4.4,
    tipWhiteLight: true,
  });

  if (staircases.length < targetCount) {
    addStaircase({
      type: "inverted-pyramid",
      x: 4.2,
      z: 2.1,
      baseY: 2.8,
      height: 5.4,
      rotDeg: 0,
      width: 4.2,
      landing: 4.2,
    });
  }

  // A few small square glowing floor holes placed cleanly around the duality plaza
  const smallHoleCount = targetCount > 24 ? 6 : 3;
  for (let i = 0; i < smallHoleCount && staircases.length < targetCount; i++) {
    const a = (i / smallHoleCount) * Math.PI * 2 + 0.4;
    const r = randRange(5.8, 12.5);
    const size = Number(randRange(1.4, 2.1).toFixed(1));
    const spot = findNonOverlappingHoleSpot(
      size,
      size,
      Number((Math.cos(a) * r).toFixed(2)),
      Number((Math.sin(a) * r).toFixed(2))
    );
    const firePalette = ["#ff6f14", "#ff961c", "#ffc836", "#ff5810"];
    addStaircase({
      type: i % 2 === 0 ? "block-hole" : "pyramid-hole",
      x: spot.x,
      z: spot.z,
      baseY: 0,
      height: Number(randRange(2.4, 4.2).toFixed(1)),
      rotDeg: 0,
      width: size,
      landing: size,
      glowColor: firePalette[i % firePalette.length],
      flickerFire: true,
    });
  }

  // Scatter upright pyramids and inverted pyramids with varied lengths/aspect ratios
  let safety = 0;
  while (staircases.length < targetCount && safety < 280) {
    safety++;
    const angle = randRange(0, Math.PI * 2);
    const radius = randRange(4.8, 19.0);
    const px = Number((Math.cos(angle) * radius).toFixed(2));
    const pz = Number((Math.sin(angle) * radius).toFixed(2));
    const rotDeg = pickRandom([0, 90, 180, 270]);
    const roll = Math.random();

    if (roll < 0.46) {
      // Upright pyramid with varied length (mix of compact square & elongated wedge/prism-like proportions)
      const isLong = Math.random() < 0.45;
      const w = Number(randRange(1.4, isLong ? 2.6 : 3.6).toFixed(1));
      const d = isLong
        ? Number(randRange(3.2, 6.4).toFixed(1))
        : Number((w * randRange(0.85, 1.35)).toFixed(1));
      const h = Number(randRange(1.8, 9.2).toFixed(1));
      const box = getCandidateFootprintBox(px, pz, w, d, rotDeg, 0.5);
      if (overlapsAnyObject(box)) continue;
      addStaircase({
        type: "pyramid",
        x: px,
        z: pz,
        baseY: 0,
        height: h,
        rotDeg,
        width: w,
        landing: d,
        tipWhiteLight: h >= 4.2,
      });
    } else if (roll < 0.9) {
      // Inverted pyramid on a central pillar with varied length and height
      const isLong = Math.random() < 0.45;
      const w = Number(randRange(1.6, isLong ? 2.8 : 3.6).toFixed(1));
      const d = isLong
        ? Number(randRange(3.0, 6.0).toFixed(1))
        : Number((w * randRange(0.85, 1.35)).toFixed(1));
      const h = Number(randRange(1.8, 5.8).toFixed(1));
      const pillarH = Number(randRange(1.2, 5.4).toFixed(1));
      const box = getCandidateFootprintBox(px, pz, w, d, rotDeg, 0.55);
      if (overlapsAnyObject(box)) continue;
      addStaircase({
        type: "inverted-pyramid",
        x: px,
        z: pz,
        baseY: pillarH,
        height: h,
        rotDeg,
        width: w,
        landing: d,
      });
    } else {
      // Occasional solid staircase so the walker can climb & leap across the skyline
      const steps = randInt(5, 11);
      const width = Number(randRange(1.4, 2.0).toFixed(1));
      const landing = 1.1;
      const stairDepth = steps * STEP_DEPTH + landing;
      const box = getCandidateFootprintBox(px, pz, width, stairDepth, rotDeg, 0.45);
      if (overlapsAnyObject(box)) continue;
      addStaircase({
        type: "stair",
        x: px,
        z: pz,
        baseY: 0,
        rotDeg,
        steps,
        width,
        landing,
        solidBase: true,
      });
    }
  }

  // Crisp warm/cool cross-lighting emphasizing both upright & inverted facets
  addPointLight({ x: 0, y: 13.5, z: 2.0, color: "#fff1d8", intensity: 120, distance: 68, hover: true, castShadows: true });
  addPointLight({ x: -12.0, y: 7.5, z: -8.5, color: "#80c4ff", intensity: 85, distance: 60, hover: true, castShadows: true });
  addPointLight({ x: 11.5, y: 5.5, z: 9.0, color: "#ffd0a0", intensity: 75, distance: 55, hover: true, castShadows: false });

  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();
  camera.position.set(19.0, 11.5, 22.5);
  controls.target.set(0, 3.0, 0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  startShowcaseCycle();
}

function generateRandomScene(recordUndo = true) {
  if (recordUndo) pushUndoSnapshot();
  clearAllObjects();
  clearAllLights();

  const targetCount = Math.max(1, Math.round(state.randomSceneCount));
  const sceneType = state.randomSceneType || "plaza";

  if (sceneType === "walled-park") {
    buildWalledParkScene(targetCount);
    return;
  }
  if (sceneType === "ceremonial") {
    buildCeremonialPitsScene(targetCount);
    return;
  }
  if (sceneType === "blue-pool") {
    buildBluePoolScene(targetCount);
    return;
  }
  if (sceneType === "stair-citadel") {
    buildStairCitadelScene(targetCount);
    return;
  }
  if (sceneType === "step-terrace") {
    buildStepTerraceScene(targetCount);
    return;
  }
  if (sceneType === "inverted-spires") {
    buildInvertedSpiresScene(targetCount);
    return;
  }
  if (sceneType === "pyramid-duality") {
    buildPyramidDualityScene(targetCount);
    return;
  }

  const maxScatterRadius = targetCount > 24 ? 19.5 : 12.5;
  const maxSafety = Math.max(100, targetCount * 4);

  const LIGHT_PALETTES = [
    ["#fff1d6", "#7cb7ff", "#ffb978"],
    ["#ffd6b0", "#a6c8ff", "#d4b8ff"],
    ["#ffe8c2", "#7ee0d2", "#ffc29e"],
    ["#fff6e5", "#9db4ff", "#ffcf99"],
  ];
  const palette = pickRandom(LIGHT_PALETTES);

  // 1. Central monolith block (crowned with a pyramid if target count allows)
  const heroWidth = Number(randRange(2.0, 3.4).toFixed(1));
  const heroDepth = heroWidth;
  const heroHeight = Number(randRange(2.6, 5.2).toFixed(1));
  const hero = addStaircase({
    type: "block",
    x: 0,
    z: Number((heroDepth / 2).toFixed(2)),
    baseY: 0,
    height: heroHeight,
    rotDeg: 0,
    width: heroWidth,
    landing: heroDepth,
  });

  if (staircases.length < targetCount && Math.random() < 0.78) {
    addStaircase({
      type: "pyramid",
      x: hero.x,
      z: hero.z,
      baseY: heroHeight,
      height: Number((heroWidth * randRange(0.75, 1.45)).toFixed(2)),
      rotDeg: 0,
      width: heroWidth,
      landing: heroDepth,
    });
  }

  // 2. Branching staircase chains rising from ground around the plaza
  const chainCount = Math.min(3, Math.max(1, Math.floor(targetCount / 3)));
  const startAngles = [0, 90, 180, 270].sort(() => Math.random() - 0.5).slice(0, chainCount);

  for (const angle of startAngles) {
    if (staircases.length >= targetCount) break;
    const rad = THREE.MathUtils.degToRad(angle);
    const dist = heroWidth / 2 + randRange(2.8, 5.2);
    const startX = Number((-Math.sin(rad) * dist + randRange(-1.0, 1.0)).toFixed(2));
    const startZ = Number((Math.cos(rad) * dist + randRange(-1.0, 1.0)).toFixed(2));

    let current = addStaircase({
      type: "stair",
      x: startX,
      z: startZ,
      baseY: 0,
      rotDeg: angle,
      steps: randInt(5, 10),
      width: DEFAULT_STAIR_WIDTH,
      landing: DEFAULT_STAIR_LANDING,
      solidBase: true,
    });

    const segments = randInt(1, 2);
    for (let seg = 0; seg < segments && staircases.length < targetCount; seg++) {
      setSingleSelection(current.id);
      addFromTopOfSelected(pickRandom(["straight", "left", "right"]));
      current = getSelectedStair();
      if (!current) break;
      current.steps = randInt(4, 9);
      rebuildStairMesh(current);
    }

    if (current && staircases.length < targetCount && Math.random() < 0.65) {
      setSingleSelection(current.id);
      addPyramid();
    }
  }

  // 3. Fill any remaining count with accent plinth blocks, pyramids, and stairs
  let safety = 0;
  while (staircases.length < targetCount && safety < maxSafety) {
    safety++;
    const remaining = targetCount - staircases.length;
    const theta = randRange(0, Math.PI * 2);
    const radius = randRange(4.8, maxScatterRadius);
    const roll = Math.random();

    if (roll < 0.58) {
      const w = Number(randRange(1.0, 2.3).toFixed(1));
      const d = Number((w * randRange(0.8, 1.2)).toFixed(1));
      const h = Number(randRange(1.2, 5.0).toFixed(1));
      const bx = Number((Math.cos(theta) * radius).toFixed(2));
      const bz = Number((Math.sin(theta) * radius).toFixed(2));
      const rotDeg = pickRandom([0, 90, 180, 270]);
      if (overlapsAnyHole(getCandidateFootprintBox(bx, bz, w, d, rotDeg, 0.35))) continue;
      const block = addStaircase({
        type: "block",
        x: bx,
        z: bz,
        baseY: 0,
        height: h,
        rotDeg,
        width: w,
        landing: d,
      });

      if (remaining >= 2 && Math.random() < 0.72) {
        setSingleSelection(block.id);
        addPyramid();
        const pyr = getSelectedStair();
        if (pyr) {
          pyr.height = Number((w * randRange(0.9, 1.8)).toFixed(2));
          rebuildStairMesh(pyr);
        }
      }
    } else if (roll < 0.78) {
      const steps = randInt(4, 10);
      const sx = Number((Math.cos(theta) * radius).toFixed(2));
      const sz = Number((Math.sin(theta) * radius).toFixed(2));
      const rotDeg = pickRandom([0, 90, 180, 270]);
      const stairDepth = steps * STEP_DEPTH + DEFAULT_STAIR_LANDING;
      if (overlapsAnyHole(getCandidateFootprintBox(sx, sz, DEFAULT_STAIR_WIDTH, stairDepth, rotDeg, 0.35))) continue;
      addStaircase({
        type: "stair",
        x: sx,
        z: sz,
        baseY: 0,
        rotDeg,
        steps,
        width: DEFAULT_STAIR_WIDTH,
        landing: DEFAULT_STAIR_LANDING,
        solidBase: true,
      });
    } else if (roll < 0.9) {
      const size = Number(randRange(1.1, 2.5).toFixed(1));
      const px = Number((Math.cos(theta) * radius).toFixed(2));
      const pz = Number((Math.sin(theta) * radius).toFixed(2));
      const rotDeg = pickRandom([0, 90, 180, 270]);
      if (overlapsAnyHole(getCandidateFootprintBox(px, pz, size, size, rotDeg, 0.35))) continue;
      addStaircase({
        type: "pyramid",
        x: px,
        z: pz,
        baseY: 0,
        height: Number((size * randRange(0.9, 1.65)).toFixed(2)),
        rotDeg,
        width: size,
        landing: size,
      });
    } else {
      // Dramatic recessed floor holes: mix of square pits and long rectangular trenches/canyons,
      // placed cleanly outside all existing object footprints.
      const holeType = Math.random() < 0.45 ? "pyramid-hole" : "block-hole";
      const isLong = Math.random() < 0.48;
      let holeW;
      let holeL;
      if (isLong) {
        const shortSide = Number(randRange(1.0, 1.9).toFixed(1));
        const longSide = Number(randRange(4.2, 9.2).toFixed(1));
        if (Math.random() < 0.5) {
          holeW = longSide;
          holeL = shortSide;
        } else {
          holeW = shortSide;
          holeL = longSide;
        }
      } else {
        const size = Number(randRange(1.4, 2.8).toFixed(1));
        holeW = size;
        holeL = Number((size * randRange(0.85, 1.35)).toFixed(1));
      }
      const spot = findNonOverlappingHoleSpot(
        holeW,
        holeL,
        Number((Math.cos(theta) * radius).toFixed(2)),
        Number((Math.sin(theta) * radius).toFixed(2))
      );
      addStaircase({
        type: holeType,
        x: spot.x,
        z: spot.z,
        baseY: 0,
        height: Number(randRange(2.0, 5.2).toFixed(1)),
        rotDeg: 0,
        width: holeW,
        landing: holeL,
      });
    }
  }

  // 4. Dramatic multi-light setup
  const lightCount = randInt(2, 3);
  for (let i = 0; i < lightCount; i++) {
    const theta = (i / lightCount) * Math.PI * 2 + randRange(0.2, 0.8);
    const r = i === 0 ? randRange(1.5, 3.2) : randRange(5.5, 9.0);
    const lx = Number((Math.cos(theta) * r).toFixed(1));
    const lz = Number((Math.sin(theta) * r).toFixed(1));
    const ly = Number((i === 0 ? heroHeight + randRange(2.4, 4.5) : randRange(4.0, 8.8)).toFixed(1));
    addPointLight({
      x: lx,
      y: ly,
      z: lz,
      color: palette[i % palette.length],
      intensity: i === 0 ? randInt(75, 115) : randInt(45, 85),
      distance: 58,
      hover: true,
      castShadows: i < 2,
    });
  }

  // Clear selection so the generated composition renders cleanly without highlight tint
  setSingleSelection(null);
  updateSelectionVisuals();
  refreshStairUI();
  selectedLightId = null;
  updateLightSelectionVisuals();
  refreshLightUI();

  // Slightly pull camera back for a dramatic framing of the generated scene
  const camDist = targetCount > 24 ? 26 : 18;
  const camAngle = randRange(0.55, 0.95);
  camera.position.set(
    Math.sin(camAngle) * camDist,
    randRange(targetCount > 24 ? 11.5 : 8.5, targetCount > 24 ? 15.0 : 11.5),
    Math.cos(camAngle) * camDist
  );
  controls.target.set(0, heroHeight * 0.45, 0);
  controls.update();
  rebuildGroundMarkings();
  rebuildForest();
  startShowcaseCycle();
  exploreAngle = camAngle;
}

function getItemFootprintBox(item, pad = 0) {
  const depth = getStairTotalDepth(item);
  const hw = item.width / 2;
  const rad = THREE.MathUtils.degToRad(item.rotDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners = [
    [-hw, 0],
    [hw, 0],
    [hw, -depth],
    [-hw, -depth],
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [lx, lz] of corners) {
    const wx = item.x + lx * cos + lz * sin;
    const wz = item.z - lx * sin + lz * cos;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }
  return {
    minX: minX - pad,
    maxX: maxX + pad,
    minZ: minZ - pad,
    maxZ: maxZ + pad,
  };
}

function boxesOverlapXZ(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

function getCandidateFootprintBox(x, z, width, depth, rotDeg = 0, pad = 0) {
  return getItemFootprintBox(
    { type: "block", x, z, width, landing: depth, rotDeg, steps: 0, baseY: 0, height: 1 },
    pad
  );
}

function overlapsAnyHole(candidateBox, pad = 0) {
  for (const s of staircases) {
    if (!isHoleType(s.type)) continue;
    if (boxesOverlapXZ(candidateBox, getItemFootprintBox(s, pad))) {
      return true;
    }
  }
  return false;
}

function overlapsAnyObject(candidateBox) {
  for (const s of staircases) {
    if (boxesOverlapXZ(candidateBox, getItemFootprintBox(s, 0.35))) {
      return true;
    }
  }
  return false;
}

function findNonOverlappingHoleSpot(width, length, defaultX = 0, defaultZ = 4.5) {
  const testBox = (x, z) => ({
    minX: x - width / 2 - 0.35,
    maxX: x + width / 2 + 0.35,
    minZ: z - length - 0.35,
    maxZ: z + 0.35,
  });

  if (!overlapsAnyObject(testBox(defaultX, defaultZ))) {
    return { x: defaultX, z: defaultZ };
  }

  // Spiral outward to guarantee a clean non-overlapping opening in the concrete floor
  for (let r = 2.8; r <= 26; r += 1.6) {
    const steps = Math.max(12, Math.round(r * 4));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const x = Number((Math.cos(a) * r).toFixed(2));
      const z = Number((Math.sin(a) * r).toFixed(2));
      if (!overlapsAnyObject(testBox(x, z))) {
        return { x, z };
      }
    }
  }
  return { x: defaultX, z: defaultZ };
}

function addHole(type = "block-hole") {
  const size = Number(DEFAULT_STAIR_WIDTH.toFixed(1));
  const spot = findNonOverlappingHoleSpot(
    size,
    size,
    type === "block-hole" ? -4.2 : 4.2,
    4.5
  );
  addStaircase({
    type,
    x: spot.x,
    z: spot.z,
    baseY: 0,
    height: 3.0,
    rotDeg: 0,
    width: size,
    landing: size,
  });
}

function addTower(randomHeight = false) {
  pushUndoSnapshot();

  const theta = randRange(0, Math.PI * 2);
  const radius = staircases.length === 0 ? 0 : randRange(3.2, 11.5);
  const x = staircases.length === 0 ? 0 : Number((Math.cos(theta) * radius).toFixed(2));
  const z = staircases.length === 0 ? 0.75 : Number((Math.sin(theta) * radius).toFixed(2));

  const width = randomHeight ? Number(randRange(1.1, 2.4).toFixed(1)) : DEFAULT_STAIR_WIDTH;
  const depth = width;
  const blockHeight = randomHeight
    ? Number(randRange(1.6, 8.5).toFixed(1))
    : Number(state.newHeight.toFixed(1));
  const pyramidHeight = Number((width * (randomHeight ? randRange(0.9, 1.8) : 1.15)).toFixed(2));
  const rotDeg = randomHeight ? pickRandom([0, 90, 180, 270]) : 0;

  const block = addStaircase({
    type: "block",
    x,
    z,
    baseY: 0,
    height: blockHeight,
    rotDeg,
    width,
    landing: depth,
  });

  const pyramid = addStaircase({
    type: "pyramid",
    x,
    z,
    baseY: blockHeight,
    height: pyramidHeight,
    rotDeg,
    width,
    landing: depth,
  });

  // Multi-select both the block and its pyramid so the user can drag the tower together immediately
  selectedStairIds.clear();
  selectedStairIds.add(block.id);
  selectedStairIds.add(pyramid.id);
  selectedStairId = block.id;
  updateSelectionVisuals();
  refreshStairUI();

  if (autoExplore) {
    refreshExploreBounds();
  }
}

function addRandomObject() {
  pushUndoSnapshot();

  const roll = Math.random();
  const candidates = staircases.filter((s) => s.type !== "pyramid");

  // 35%: attach a staircase or pyramid onto an existing block/staircase if available
  if (candidates.length > 0 && roll < 0.35) {
    const parent = pickRandom(candidates);
    setSingleSelection(parent.id);
    if (Math.random() < 0.45) {
      addPyramid();
      const pyr = getSelectedStair();
      if (pyr) {
        pyr.height = Number((Math.max(pyr.width, pyr.landing) * randRange(0.75, 1.6)).toFixed(2));
        rebuildStairMesh(pyr);
      }
    } else {
      const turn = pickRandom(["straight", "left", "right"]);
      addFromTopOfSelected(turn);
      const st = getSelectedStair();
      if (st) {
        st.steps = randInt(4, 11);
        rebuildStairMesh(st);
      }
    }
  } else if (roll < 0.65) {
    // Grounded solid block (often topped with a pyramid)
    const theta = randRange(0, Math.PI * 2);
    const radius = randRange(3.2, 12.5);
    const w = Number(randRange(1.0, 2.6).toFixed(1));
    const d = Number((w * randRange(0.75, 1.25)).toFixed(1));
    const h = Number(randRange(1.2, 5.2).toFixed(1));
    const block = addStaircase({
      type: "block",
      x: Number((Math.cos(theta) * radius).toFixed(2)),
      z: Number((Math.sin(theta) * radius).toFixed(2)),
      baseY: 0,
      height: h,
      rotDeg: pickRandom([0, 90, 180, 270]),
      width: w,
      landing: d,
    });
    if (Math.random() < 0.55) {
      setSingleSelection(block.id);
      addPyramid();
      const pyr = getSelectedStair();
      if (pyr) {
        pyr.height = Number((w * randRange(0.8, 1.65)).toFixed(2));
        rebuildStairMesh(pyr);
      }
    }
  } else if (roll < 0.88) {
    // Free-standing staircase starting from the ground
    const theta = randRange(0, Math.PI * 2);
    const radius = randRange(3.0, 11.5);
    addStaircase({
      type: "stair",
      x: Number((Math.cos(theta) * radius).toFixed(2)),
      z: Number((Math.sin(theta) * radius).toFixed(2)),
      baseY: 0,
      rotDeg: pickRandom([0, 90, 180, 270]),
      steps: randInt(5, 12),
      width: DEFAULT_STAIR_WIDTH,
      landing: DEFAULT_STAIR_LANDING,
      solidBase: true,
    });
  } else {
    // Standalone ground pyramid
    const theta = randRange(0, Math.PI * 2);
    const radius = randRange(3.5, 12.0);
    const size = Number(randRange(1.1, 2.6).toFixed(1));
    addStaircase({
      type: "pyramid",
      x: Number((Math.cos(theta) * radius).toFixed(2)),
      z: Number((Math.sin(theta) * radius).toFixed(2)),
      baseY: 0,
      height: Number((size * randRange(0.9, 1.6)).toFixed(2)),
      rotDeg: pickRandom([0, 90, 180, 270]),
      width: size,
      landing: size,
    });
  }

  if (autoExplore) {
    refreshExploreBounds();
  }
}

function resetStaircases() {
  clearAllObjects();
  // Center the initial 10-step staircase (depth 10*0.42 + 0.8 = 5.0) around Z=0
  addStaircase({
    type: "stair",
    x: 0,
    z: 2.5,
    baseY: 0,
    rotDeg: 0,
    steps: 10,
    width: DEFAULT_STAIR_WIDTH,
    landing: DEFAULT_STAIR_LANDING,
    solidBase: true,
  });
}

const markingsGroup = new THREE.Group();
markingsGroup.name = "ground-markings";
scene.add(markingsGroup);

function rebuildGroundMarkings() {
  while (markingsGroup.children.length > 0) {
    const child = markingsGroup.children.pop();
    child.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material) node.material.dispose();
    });
  }

  markingsGroup.visible = state.showMarkings;
  if (!state.showMarkings) return;

  // Respect hole stencil mask so paved inlays & markings never float over recessed pits
  const makePadMat = (color, opacity, roughness = 0.92) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0.04,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilZPass: THREE.KeepStencilOp,
    });

  const makeLineMat = (color, opacity) =>
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilZPass: THREE.KeepStencilOp,
    });

  const addFlatRect = (w, d, x, z, y, rotDeg, mat) => {
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = THREE.MathUtils.degToRad(rotDeg);
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    markingsGroup.add(mesh);
  };

  const addFlatPoly = (pointsXZ, y, mat) => {
    const shape = new THREE.Shape();
    shape.moveTo(pointsXZ[0][0], -pointsXZ[0][1]);
    for (let i = 1; i < pointsXZ.length; i++) {
      shape.lineTo(pointsXZ[i][0], -pointsXZ[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = y;
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    markingsGroup.add(mesh);
  };

  // Compute city extent from placed objects
  let cityExtent = 16;
  if (staircases.length > 0) {
    const box = new THREE.Box3().setFromObject(staircasesRoot);
    if (!box.isEmpty()) {
      const rx = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
      const rz = Math.max(Math.abs(box.min.z), Math.abs(box.max.z));
      cityExtent = Math.max(11, Math.max(rx, rz) + 2.5);
    }
  }

  // Materials for calm architectural tonal zoning (straight & diagonal geometry only)
  const courtMat = makePadMat("#4f5868", 0.36, 0.94);     // lighter central diamond court
  const taupeMat = makePadMat("#695f52", 0.3, 0.93);      // warm muted stone inlay
  const slateBlueMat = makePadMat("#364152", 0.34, 0.95); // cool blue-slate diagonal wedges
  const deepSlateMat = makePadMat("#2a313d", 0.4, 0.95);  // darker charcoal outer triangles
  const roadMat = makePadMat("#232832", 0.62, 0.9);       // dark slate paved boulevard
  const curbMat = makePadMat("#9aa6bc", 0.24, 0.88);      // soft light concrete curb band
  const dashMat = makePadMat("#d6c299", 0.38, 0.85);      // muted warm accent bars
  const blockPadMat = makePadMat("#2e3542", 0.5, 0.94);   // grounded plinth pad for blocks/towers
  const warmPadMat = makePadMat("#6e6558", 0.36, 0.92);   // warm stone court for pyramids/stairs
  const holeApronMat = makePadMat("#1c212b", 0.58, 0.92); // dark frame around illuminated holes

  // 1. Creative geometric paving: rotated diamond plaza + stepped diagonal wedges & chevrons
  const innerD = Math.min(9.5, Math.max(5.5, cityExtent * 0.42));
  const midD = innerD * 1.55;
  const outerE = Math.max(12, cityExtent * 1.02);

  // Outer chamfered square backing (straight + 45° corners)
  const ch = outerE * 0.42;
  addFlatPoly(
    [
      [-outerE + ch, -outerE],
      [outerE - ch, -outerE],
      [outerE, -outerE + ch],
      [outerE, outerE - ch],
      [outerE - ch, outerE],
      [-outerE + ch, outerE],
      [-outerE, outerE - ch],
      [-outerE, -outerE + ch],
    ],
    0.004,
    deepSlateMat
  );

  // Four symmetrical diagonal triangular wedges radiating into each quadrant
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Cool blue-slate diagonal triangle tucked between cardinal & 45° axes
      addFlatPoly(
        [
          [sx * 2.2, sz * 2.2],
          [sx * (outerE * 0.86), sz * 2.2],
          [sx * 2.2, sz * (outerE * 0.86)],
        ],
        0.005,
        slateBlueMat
      );

      // Warm stone trapezoidal shard cutting across each diagonal quadrant
      const a = outerE * 0.34;
      const b = outerE * 0.54;
      const c = outerE * 0.78;
      addFlatPoly(
        [
          [sx * a, sz * b],
          [sx * b, sz * a],
          [sx * c, sz * (a * 1.38)],
          [sx * (a * 1.38), sz * c],
        ],
        0.006,
        taupeMat
      );

      // Crisp diagonal chevron stripe accent in each outer corner
      addFlatRect(2.8, 0.24, sx * (outerE * 0.68), sz * (outerE * 0.68), 0.007, sx * sz > 0 ? -45 : 45, dashMat);
      addFlatRect(1.8, 0.16, sx * (outerE * 0.76), sz * (outerE * 0.76), 0.007, sx * sz > 0 ? -45 : 45, curbMat);
    }
  }

  // Nested central 45° diamond court (two layered tonal diamonds)
  addFlatRect(midD, midD, 0, 0, 0.007, 45, taupeMat);
  addFlatRect(innerD, innerD, 0, 0, 0.008, 45, courtMat);

  // 2. Varied-width cardinal & diagonal paths with distinct surface tones (no dashed road stripes)
  const transitMat = makePadMat("#232832", 0.62, 0.9);     // narrow dark slate corridor
  const walkwayWarmMat = makePadMat("#75624e", 0.48, 0.92); // muted warm sandstone walkway
  const walkwaySageMat = makePadMat("#4b5d56", 0.44, 0.92); // quiet sage-stone walkway
  const walkwayBlueMat = makePadMat("#4a586e", 0.44, 0.92); // cool blue-grey stone walkway

  const roadLen = cityExtent * 2 + 4;
  // North-South: slightly narrower slate corridor; East-West: wider warm-stone avenue
  addFlatRect(1.15, roadLen, 0, 0, 0.009, 0, transitMat);
  addFlatRect(roadLen, 1.85, 0, 0, 0.009, 0, walkwayWarmMat);

  // Subtle curb edges along the two main axes
  const curbW = 0.09;
  for (const side of [-1, 1]) {
    addFlatRect(curbW, roadLen, side * (0.575 + curbW / 2), 0, 0.011, 0, curbMat);
    addFlatRect(roadLen, curbW, 0, side * (0.925 + curbW / 2), 0.011, 0, curbMat);
  }

  // Narrow diagonal walkway connectors in distinct cool/sage tones
  const diagLen = outerE * 1.65;
  addFlatRect(0.62, diagLen, 0, 0, 0.0085, 45, walkwayBlueMat);
  addFlatRect(0.48, diagLen, 0, 0, 0.0085, -45, walkwaySageMat);

  // 2b. Meandering curved walkways sweeping softly across the city quadrants
  const curveSpecs = [
    {
      pts: [
        [-outerE * 0.72, -outerE * 0.25],
        [-outerE * 0.36, -outerE * 0.42],
        [0, -outerE * 0.28],
        [outerE * 0.35, -outerE * 0.48],
        [outerE * 0.75, -outerE * 0.18],
      ],
      width: 0.68,
      mat: walkwayWarmMat,
    },
    {
      pts: [
        [-outerE * 0.65, outerE * 0.3],
        [-outerE * 0.28, outerE * 0.46],
        [outerE * 0.1, outerE * 0.26],
        [outerE * 0.42, outerE * 0.5],
        [outerE * 0.72, outerE * 0.24],
      ],
      width: 0.56,
      mat: walkwaySageMat,
    },
    {
      pts: [
        [-outerE * 0.24, -outerE * 0.74],
        [-outerE * 0.42, -outerE * 0.25],
        [-outerE * 0.22, outerE * 0.18],
        [-outerE * 0.38, outerE * 0.68],
      ],
      width: 0.5,
      mat: walkwayBlueMat,
    },
    {
      pts: [
        [outerE * 0.28, -outerE * 0.7],
        [outerE * 0.45, -outerE * 0.2],
        [outerE * 0.24, outerE * 0.22],
        [outerE * 0.4, outerE * 0.7],
      ],
      width: 0.58,
      mat: walkwayWarmMat,
    },
  ];

  for (const spec of curveSpecs) {
    const curve = new THREE.CatmullRomCurve3(
      spec.pts.map(([px, pz]) => new THREE.Vector3(px, 0, pz))
    );
    const ribbonGeo = buildPathRibbonGeometry(curve, spec.width, 44);
    ribbonGeo.translate(0, -0.006, 0); // sit cleanly at y = 0.010
    const ribbonMesh = new THREE.Mesh(ribbonGeo, spec.mat);
    ribbonMesh.receiveShadow = true;
    ribbonMesh.renderOrder = 2;
    markingsGroup.add(ribbonMesh);
  }

  // 3. Filled tonal aprons beneath grounded structures, pyramids, staircases & holes
  const accentPts = [];
  const pushLocalSeg = (arr, item, lx1, lz1, lx2, lz2, segY = 0.016) => {
    const rad = THREE.MathUtils.degToRad(item.rotDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const x1 = item.x + lx1 * cos + lz1 * sin;
    const z1 = item.z - lx1 * sin + lz1 * cos;
    const x2 = item.x + lx2 * cos + lz2 * sin;
    const z2 = item.z - lx2 * sin + lz2 * cos;
    arr.push(x1, segY, z1, x2, segY, z2);
  };

  for (const s of staircases) {
    if (s.baseY > 0.25 && !isHoleType(s.type)) continue;

    const hw = s.width / 2;
    const depth = getStairTotalDepth(s);
    const pad = isHoleType(s.type) ? 0.58 : s.type === "stair" ? 0.36 : 0.62;
    const rad = THREE.MathUtils.degToRad(s.rotDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const centerZLocal = -depth / 2;
    const wx = s.x + centerZLocal * sin;
    const wz = s.z + centerZLocal * cos;

    const padMat = isHoleType(s.type)
      ? holeApronMat
      : s.type === "pyramid" || s.type === "stair"
      ? warmPadMat
      : blockPadMat;

    addFlatRect(s.width + pad * 2, depth + pad * 2, wx, wz, 0.013, s.rotDeg, padMat);

    // Crisp minimal corner edge accents around holes and pyramids only (reduces visual clutter)
    if (isHoleType(s.type) || s.type === "pyramid") {
      const x0 = -hw - pad;
      const x1 = hw + pad;
      const z0 = pad;
      const z1 = -depth - pad;
      pushLocalSeg(accentPts, s, x0, z0, x1, z0);
      pushLocalSeg(accentPts, s, x1, z0, x1, z1);
      pushLocalSeg(accentPts, s, x1, z1, x0, z1);
      pushLocalSeg(accentPts, s, x0, z1, x0, z0);
    }
  }

  if (accentPts.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(accentPts, 3));
    const lines = new THREE.LineSegments(geo, makeLineMat("#d6b982", 0.34));
    lines.renderOrder = 2;
    markingsGroup.add(lines);
  }

  // 4. Subtle light-emanating path markings radiating from lit buildings outward to the city edge
  const litBuildings = staircases
    .filter((s) => (s.type === "block" && (s.windowCount ?? 0) > 0) || (s.type === "pyramid" && s.baseY < 0.25))
    .slice(0, 10);

  const glowStripWarmMat = new THREE.MeshStandardMaterial({
    color: "#6e614e",
    emissive: "#c99a4a",
    emissiveIntensity: 0.28,
    roughness: 0.9,
    metalness: 0.04,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.KeepStencilOp,
  });

  const glowStripCoolMat = glowStripWarmMat.clone();
  glowStripCoolMat.color.set("#4e5b6e");
  glowStripCoolMat.emissive.set("#6f99c7");
  glowStripCoolMat.emissiveIntensity = 0.22;
  glowStripCoolMat.opacity = 0.25;

  const edgeLinePts = [];
  for (let bi = 0; bi < litBuildings.length; bi++) {
    const b = litBuildings[bi];
    const depth = getStairTotalDepth(b);
    const rad = THREE.MathUtils.degToRad(b.rotDeg);
    const bx = b.x + (-depth / 2) * Math.sin(rad);
    const bz = b.z + (-depth / 2) * Math.cos(rad);
    const distFromCenter = Math.hypot(bx, bz);
    if (distFromCenter < 1.2) continue;

    // Direction pointing outward from city center with gentle organic meandering curve
    const baseAngle = Math.atan2(bz, bx);
    const startDist = distFromCenter + Math.max(b.width, depth) * 0.52;
    const endDist = outerE + 2.4;
    if (endDist - startDist < 1.5) continue;

    const rand = createSeededRand((b.windowSeed ?? b.id * 97) + 911);
    const swayAmp = 0.14 + rand() * 0.22;
    const swayFreq = 1.4 + rand() * 1.1;
    const phase = rand() * Math.PI * 2;
    const dirSign = bi % 2 === 0 ? 1 : -1;

    const pts = [];
    const ctrlCount = 5;
    for (let k = 0; k <= ctrlCount; k++) {
      const f = k / ctrlCount;
      const r = startDist + f * (endDist - startDist);
      const sway = k === 0 ? 0 : Math.sin(f * Math.PI * swayFreq + phase) * swayAmp * f * dirSign;
      const a = baseAngle + sway;
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    const stripW = b.type === "block" ? 0.42 : 0.32;
    const mat = b.type === "block" ? glowStripWarmMat : glowStripCoolMat;

    const ribbonGeo = buildPathRibbonGeometry(curve, stripW, 32);
    ribbonGeo.translate(0, -0.0045, 0); // sit cleanly at y = 0.0115
    const ribbonMesh = new THREE.Mesh(ribbonGeo, mat);
    ribbonMesh.receiveShadow = true;
    ribbonMesh.renderOrder = 2;
    markingsGroup.add(ribbonMesh);

    // Subtle hairline shoulder borders curving smoothly along both sides of the path
    const segs = 28;
    const halfEdge = stripW * 0.56;
    const pPrev = new THREE.Vector3();
    const pCur = new THREE.Vector3();
    const tan = new THREE.Vector3();
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      curve.getPoint(t0, pPrev);
      curve.getPoint(t1, pCur);
      curve.getTangent(t0, tan);
      const px0 = -tan.z * halfEdge;
      const pz0 = tan.x * halfEdge;
      curve.getTangent(t1, tan);
      const px1 = -tan.z * halfEdge;
      const pz1 = tan.x * halfEdge;

      edgeLinePts.push(
        pPrev.x + px0, 0.014, pPrev.z + pz0,
        pCur.x + px1, 0.014, pCur.z + pz1,
        pPrev.x - px0, 0.014, pPrev.z - pz0,
        pCur.x - px1, 0.014, pCur.z - pz1
      );
    }
  }

  if (edgeLinePts.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(edgeLinePts, 3));
    const lines = new THREE.LineSegments(geo, makeLineMat("#d6b982", 0.2));
    lines.renderOrder = 2;
    markingsGroup.add(lines);
  }

  // 5. Decorative triangular geometric motifs tucked into open, unoccupied ground sections
  const motifRand = createSeededRand(staircases.length * 197 + 421);
  const motifLinePts = [];
  const placedMotifs = [];
  const maxMotifs = 8;

  const pushTri = (cx, cz, radius, rot, yLevel, mat) => {
    const pts = [];
    for (let i = 0; i < 3; i++) {
      const a = rot + (i / 3) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * radius, cz + Math.sin(a) * radius]);
    }
    addFlatPoly(pts, yLevel, mat);
    return pts;
  };

  const pushTriOutline = (pts, yLevel) => {
    for (let i = 0; i < 3; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % 3];
      motifLinePts.push(p0[0], yLevel, p0[1], p1[0], yLevel, p1[1]);
    }
  };

  const motifMatA = makePadMat("#4e5c6e", 0.3, 0.94);  // muted slate-blue
  const motifMatB = makePadMat("#7d6f5a", 0.28, 0.93); // soft warm taupe
  const motifMatC = makePadMat("#3f544f", 0.3, 0.94);  // quiet pine-slate

  for (let attempt = 0; attempt < 90 && placedMotifs.length < maxMotifs; attempt++) {
    const a = motifRand() * Math.PI * 2;
    const r = 4.6 + motifRand() * (cityExtent - 2.2);
    const mx = Math.cos(a) * r;
    const mz = Math.sin(a) * r;

    // Keep clear of the main cardinal corridors
    if (Math.abs(mx) < 2.2 || Math.abs(mz) < 2.2) continue;
    // Keep clear of every structure and hole with generous open concrete margin
    const foot = { minX: mx - 2.1, maxX: mx + 2.1, minZ: mz - 2.1, maxZ: mz + 2.1 };
    if (overlapsAnyObject(foot)) continue;
    // Keep motifs spaced apart so empty areas stay calm and intentional
    if (placedMotifs.some((p) => Math.hypot(p.x - mx, p.z - mz) < 4.8)) continue;

    placedMotifs.push({ x: mx, z: mz });
    const size = 1.15 + motifRand() * 0.7;
    const rot = motifRand() * Math.PI * 2;
    const style = placedMotifs.length % 3;

    if (style === 0) {
      // Nested alternating rotated triangles
      const outer = pushTri(mx, mz, size, rot, 0.008, motifMatA);
      pushTriOutline(outer, 0.0145);
      const mid = pushTri(mx, mz, size * 0.64, rot + Math.PI, 0.009, motifMatB);
      pushTriOutline(mid, 0.0145);
      pushTri(mx, mz, size * 0.3, rot, 0.01, motifMatC);
    } else if (style === 1) {
      // Subdivided mosaic triangle (outer + 3 corner sub-triangles)
      const outer = pushTri(mx, mz, size, rot, 0.008, motifMatB);
      pushTriOutline(outer, 0.0145);
      const m01 = [(outer[0][0] + outer[1][0]) / 2, (outer[0][1] + outer[1][1]) / 2];
      const m12 = [(outer[1][0] + outer[2][0]) / 2, (outer[1][1] + outer[2][1]) / 2];
      const m20 = [(outer[2][0] + outer[0][0]) / 2, (outer[2][1] + outer[0][1]) / 2];
      addFlatPoly([outer[0], m01, m20], 0.0095, motifMatA);
      addFlatPoly([m01, outer[1], m12], 0.0095, motifMatC);
      addFlatPoly([m20, m12, outer[2]], 0.0095, motifMatA);
      pushTriOutline([m01, m12, m20], 0.0145);
    } else {
      // Three slender triangles radiating in a crisp geometric pinwheel
      for (let k = 0; k < 3; k++) {
        const ka = rot + (k / 3) * Math.PI * 2;
        const tx = mx + Math.cos(ka) * (size * 0.48);
        const tz = mz + Math.sin(ka) * (size * 0.48);
        const tri = pushTri(tx, tz, size * 0.46, ka, 0.009, k === 1 ? motifMatB : motifMatC);
        pushTriOutline(tri, 0.0145);
      }
    }
  }

  if (motifLinePts.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(motifLinePts, 3));
    const lines = new THREE.LineSegments(geo, makeLineMat("#d6c299", 0.3));
    lines.renderOrder = 2;
    markingsGroup.add(lines);
  }
}

const forestGroup = new THREE.Group();
forestGroup.name = "cone-forest";
scene.add(forestGroup);

function buildPathRibbonGeometry(curve, width, segments = 48) {
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices = [];
  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const perp = new THREE.Vector3();
  const hw = width / 2;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPoint(t, pt);
    curve.getTangent(t, tan);
    perp.set(-tan.z, 0, tan.x).normalize();

    const vIdx = i * 6;
    positions[vIdx] = pt.x - perp.x * hw;
    positions[vIdx + 1] = 0.016;
    positions[vIdx + 2] = pt.z - perp.z * hw;

    positions[vIdx + 3] = pt.x + perp.x * hw;
    positions[vIdx + 4] = 0.016;
    positions[vIdx + 5] = pt.z + perp.z * hw;

    const uvIdx = i * 4;
    uvs[uvIdx] = 0;
    uvs[uvIdx + 1] = t;
    uvs[uvIdx + 2] = 1;
    uvs[uvIdx + 3] = t;

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function isNearAnyPath(x, z, paths, margin = 1.45) {
  for (const p of paths) {
    const minDistSq = (p.width / 2 + margin) * (p.width / 2 + margin);
    for (const sample of p.samples) {
      const dx = x - sample.x;
      const dz = z - sample.z;
      if (dx * dx + dz * dz < minDistSq) return true;
    }
  }
  return false;
}

function rebuildForest() {
  while (forestGroup.children.length > 0) {
    const child = forestGroup.children.pop();
    child.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material) node.material.dispose();
    });
  }

  forestGroup.visible = state.showForest;
  if (!state.showForest) return;

  // Measure city extent so trees cleanly frame the outer perimeter without clipping buildings
  let innerRadius = 15.5;
  if (staircases.length > 0) {
    const box = new THREE.Box3().setFromObject(staircasesRoot);
    if (!box.isEmpty()) {
      const cx = (box.min.x + box.max.x) / 2;
      const cz = (box.min.z + box.max.z) / 2;
      const rx = (box.max.x - box.min.x) / 2 + Math.abs(cx);
      const rz = (box.max.z - box.min.z) / 2 + Math.abs(cz);
      innerRadius = Math.max(13, Math.hypot(rx, rz) * 0.72 + 2.8);
    }
  }
  const outerRadius = innerRadius + 24;

  // Create organic partial-grove clusters around the horizon
  const groveCount = 6;
  const groves = [];
  for (let i = 0; i < groveCount; i++) {
    groves.push({
      angle: (i / groveCount) * Math.PI * 2 + randRange(-0.28, 0.28),
      spread: randRange(0.32, 0.65),
    });
  }

  // Build 3–5 dimly lit winding paths radiating out from the city straight through the forest
  const pathCount = randInt(3, 5);
  const pathPalettes = [
    { color: "#ffd89e", emissive: "#b8823c" }, // soft warm amber
    { color: "#b6d4f2", emissive: "#4f739c" }, // faint moonlight blue
    { color: "#ffe8c4", emissive: "#9e7d4f" }, // pale lantern cream
    { color: "#9ee2d4", emissive: "#3b7f75" }, // subtle dim teal
    { color: "#d6c4ff", emissive: "#655099" }, // quiet twilight violet
  ];
  const paths = [];
  const lampGeo = new THREE.SphereGeometry(0.065, 8, 8);

  for (let i = 0; i < pathCount; i++) {
    // Steer paths right through the forest groves so they carve luminous clearings
    const grove = groves[Math.floor((i / pathCount) * groveCount) % groveCount];
    const baseAngle = grove.angle + randRange(-0.22, 0.22);
    const width = randRange(1.05, 1.65);
    const pts = [];
    const startR = Math.max(6.5, innerRadius * 0.45);
    const endR = outerRadius + 5.5;
    const ctrlCount = 5;

    for (let k = 0; k <= ctrlCount; k++) {
      const f = k / ctrlCount;
      const r = startR + f * (endR - startR);
      const sway = k === 0 ? 0 : Math.sin(f * Math.PI * 1.8 + i * 1.7) * randRange(0.06, 0.14);
      const a = baseAngle + sway;
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    const samples = curve.getPoints(40);
    paths.push({ curve, width, samples });

    const tint = pathPalettes[i % pathPalettes.length];
    // Varied subtle brightness levels across paths (some barely visible, some gently glowing)
    const dimLevel = randRange(0.14, 0.52);

    const ribbonGeo = buildPathRibbonGeometry(curve, width, 48);
    const ribbonMat = new THREE.MeshStandardMaterial({
      color: "#3f4654",
      emissive: tint.emissive,
      emissiveIntensity: dimLevel,
      roughness: 0.92,
      metalness: 0.05,
      transparent: true,
      opacity: 0.65 + dimLevel * 0.35,
      depthWrite: false,
    });
    const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
    ribbonMesh.receiveShadow = true;
    ribbonMesh.name = `forest-path-${i + 1}`;
    forestGroup.add(ribbonMesh);

    // Subtle edge marker lanterns + a couple of gentle low-range pools of light per path
    const markerCount = 9;
    const markerMat = new THREE.MeshBasicMaterial({
      color: tint.color,
      transparent: true,
      opacity: Math.min(0.92, 0.32 + dimLevel * 1.15),
    });

    for (let m = 1; m <= markerCount; m++) {
      const t = m / (markerCount + 0.5);
      const p = curve.getPoint(t);
      const tan = curve.getTangent(t);
      const perpX = -tan.z;
      const perpZ = tan.x;
      const side = m % 2 === 0 ? 1 : -1;
      const lx = p.x + perpX * side * (width * 0.52);
      const lz = p.z + perpZ * side * (width * 0.52);

      const dot = new THREE.Mesh(lampGeo, markerMat);
      dot.position.set(lx, 0.14, lz);
      forestGroup.add(dot);

      // Soft halo dot for glow
      const haloMat = new THREE.SpriteMaterial({
        map: sharedGlowTexture,
        color: tint.color,
        transparent: true,
        opacity: 0.18 + dimLevel * 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(lx, 0.16, lz);
      const haloSize = 0.55 + dimLevel * 1.15;
      halo.scale.set(haloSize, haloSize, 1);
      forestGroup.add(halo);

      // Add a couple of real dim local point lights along each path to illuminate nearby trees
      if (m === 3 || m === 7) {
        const pool = new THREE.PointLight(
          tint.color,
          2.5 + dimLevel * 9.5,
          6.5 + dimLevel * 5.0,
          2
        );
        pool.position.set(lx, 0.65, lz);
        pool.castShadow = false;
        forestGroup.add(pool);
      }
    }
  }

  const treeTransforms = [];
  const maxTrees = 260;
  let attempts = 0;
  while (treeTransforms.length < maxTrees && attempts < 1600) {
    attempts++;
    const grove = pickRandom(groves);
    const angle = grove.angle + (Math.random() - 0.5) * 2 * grove.spread;
    // Denser near inner edge, tapering naturally outward
    const dist = innerRadius + Math.pow(Math.random(), 0.75) * (outerRadius - innerRadius);
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;

    // Never overlap any object, hole footprint, or forest path clearing
    const foot = { minX: x - 0.9, maxX: x + 0.9, minZ: z - 0.9, maxZ: z + 0.9 };
    if (overlapsAnyObject(foot)) continue;
    if (isNearAnyPath(x, z, paths, 0.95)) continue;

    const height = randRange(2.1, 7.2);
    const radius = height * randRange(0.16, 0.26);
    treeTransforms.push({ x, z, height, radius, rot: Math.random() * Math.PI * 2 });
  }

  if (treeTransforms.length === 0) return;

  // Unit cone (base at y = 0, apex at y = 1) scaled cleanly per instance
  const coneGeo = new THREE.ConeGeometry(1, 1, 7);
  coneGeo.translate(0, 0.5, 0);
  const coneMat = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    roughness: 0.9,
    metalness: 0.04,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(coneGeo, coneMat, treeTransforms.length);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "forest-cones";

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const palette = ["#1d332d", "#243d38", "#182924", "#29443d", "#203639", "#1b2e2a"];

  for (let i = 0; i < treeTransforms.length; i++) {
    const tr = treeTransforms[i];
    dummy.position.set(tr.x, 0, tr.z);
    dummy.rotation.set(0, tr.rot, 0);
    dummy.scale.set(tr.radius, tr.height, tr.radius);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);

    color.set(pickRandom(palette));
    // Slight brightness jitter for natural moonlight variation
    color.multiplyScalar(0.85 + Math.random() * 0.35);
    mesh.setColorAt(i, color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  forestGroup.add(mesh);
}

// Assemble scene
const floorMesh = buildFloor();
const starfield = buildStars();

const gridHelper = new THREE.GridHelper(50, 50, "#4c5b75", "#242c3b");
gridHelper.position.y = 0.01;
gridHelper.visible = state.showGrid;
scene.add(gridHelper);

// ---------------------------------------------------------------------------
// UI Controls Wiring
// ---------------------------------------------------------------------------
const ui = {
  panel: document.getElementById("control-panel"),
  togglePanel: document.getElementById("toggle-panel"),
  randomScene: document.getElementById("random-scene"),
  randomSceneType: document.getElementById("random-scene-type"),
  randomCount: document.getElementById("random-count"),
  randomCountVal: document.getElementById("random-count-val"),
  autoExplore: document.getElementById("auto-explore"),
  toggleWalker: document.getElementById("toggle-walker"),
  toggleFpv: document.getElementById("toggle-fpv"),
  togglePause: document.getElementById("toggle-pause"),
  pauseBadge: document.getElementById("pause-badge"),
  exploreMode: document.getElementById("explore-mode"),
  hudHint: document.getElementById("hud-hint"),
  addTopStraight: document.getElementById("add-top-straight"),
  addTopLeft: document.getElementById("add-top-left"),
  addTopRight: document.getElementById("add-top-right"),
  addGroundStair: document.getElementById("add-ground-stair"),
  addSolidBlock: document.getElementById("add-solid-block"),
  addPyramid: document.getElementById("add-pyramid"),
  addTower: document.getElementById("add-tower"),
  addRandomTower: document.getElementById("add-random-tower"),
  addBlockHole: document.getElementById("add-block-hole"),
  addPyramidHole: document.getElementById("add-pyramid-hole"),
  addRandomObject: document.getElementById("add-random-object"),
  newHeight: document.getElementById("new-height"),
  newHeightVal: document.getElementById("new-height-val"),
  stairCount: document.getElementById("stair-count"),
  stairSelect: document.getElementById("stair-select"),
  selectedControls: document.getElementById("selected-controls"),
  selBaseInfo: document.getElementById("sel-base-info"),
  selTopInfo: document.getElementById("sel-top-info"),
  baseYRow: document.getElementById("base-y-row"),
  blockHeightRow: document.getElementById("block-height-row"),
  heightLabel: document.getElementById("height-label"),
  blockHeight: document.getElementById("block-height"),
  blockHeightVal: document.getElementById("block-height-val"),
  blockWindowsRow: document.getElementById("block-windows-row"),
  blockWindows: document.getElementById("block-windows"),
  blockWindowsVal: document.getElementById("block-windows-val"),
  blockCutoutRow: document.getElementById("block-cutout-row"),
  blockCutout: document.getElementById("block-cutout"),
  stairBaseY: document.getElementById("stair-base-y"),
  stairBaseYVal: document.getElementById("stair-base-y-val"),
  stairX: document.getElementById("stair-x"),
  stairXVal: document.getElementById("stair-x-val"),
  stairZ: document.getElementById("stair-z"),
  stairZVal: document.getElementById("stair-z-val"),
  stairRotVal: document.getElementById("stair-rot-val"),
  rotBtns: Array.from(document.querySelectorAll(".rot-btn")),
  stepsRow: document.getElementById("steps-row"),
  stairSteps: document.getElementById("stair-steps"),
  stepsVal: document.getElementById("steps-val"),
  stairWidth: document.getElementById("stair-width"),
  stairWidthVal: document.getElementById("stair-width-val"),
  depthLabel: document.getElementById("depth-label"),
  stairLanding: document.getElementById("stair-landing"),
  stairLandingVal: document.getElementById("stair-landing-val"),
  solidBaseRow: document.getElementById("solid-base-row"),
  stairSolidBase: document.getElementById("stair-solid-base"),
  deleteStair: document.getElementById("delete-stair"),
  addLight: document.getElementById("add-light"),
  lightCount: document.getElementById("light-count"),
  lightSelect: document.getElementById("light-select"),
  selectedLightControls: document.getElementById("selected-light-controls"),
  lightColor: document.getElementById("light-color"),
  lightIntensity: document.getElementById("light-intensity"),
  lightIntensityVal: document.getElementById("light-intensity-val"),
  lightDistance: document.getElementById("light-distance"),
  lightDistanceVal: document.getElementById("light-distance-val"),
  lightY: document.getElementById("light-y"),
  lightYVal: document.getElementById("light-y-val"),
  lightX: document.getElementById("light-x"),
  lightXVal: document.getElementById("light-x-val"),
  lightZ: document.getElementById("light-z"),
  lightZVal: document.getElementById("light-z-val"),
  lightHover: document.getElementById("light-hover"),
  lightShadows: document.getElementById("light-shadows"),
  deleteLight: document.getElementById("delete-light"),
  ambientIntensity: document.getElementById("ambient-intensity"),
  ambientVal: document.getElementById("ambient-val"),
  starBrightness: document.getElementById("star-brightness"),
  starVal: document.getElementById("star-val"),
  fogDensity: document.getElementById("fog-density"),
  fogVal: document.getElementById("fog-val"),
  showMarkings: document.getElementById("show-markings"),
  showForest: document.getElementById("show-forest"),
  showGrid: document.getElementById("show-grid"),
  saveScene: document.getElementById("save-scene"),
  loadScene: document.getElementById("load-scene"),
  loadSceneInput: document.getElementById("load-scene-input"),
  resetCamera: document.getElementById("reset-camera"),
  resetScene: document.getElementById("reset-scene"),
  undoBtn: document.getElementById("undo-btn"),
};

// ---------------------------------------------------------------------------
// Undo History Helpers
// ---------------------------------------------------------------------------
function captureSnapshot() {
  return {
    nextStairId,
    selectedStairId,
    selectedStairIds: Array.from(selectedStairIds),
    staircases: staircases.map((s) => ({
      id: s.id,
      type: s.type,
      name: s.name,
      x: s.x,
      z: s.z,
      baseY: s.baseY,
      height: s.height,
      rotDeg: s.rotDeg,
      steps: s.steps,
      width: s.width,
      landing: s.landing,
      solidBase: s.solidBase,
      windowSeed: s.windowSeed,
      windowCount: s.windowCount,
      glowColor: s.glowColor,
      hasCutout: s.hasCutout,
    })),
    nextLightId,
    selectedLightId,
    pointLights: pointLights.map((l) => ({
      id: l.id,
      name: l.name,
      color: l.color,
      intensity: l.intensity,
      distance: l.distance,
      x: l.x,
      y: l.y,
      z: l.z,
      hover: l.hover,
      castShadows: l.castShadows,
      phase: l.phase,
    })),
  };
}

function updateUndoUI() {
  ui.undoBtn.disabled = undoStack.length === 0;
  ui.undoBtn.title =
    undoStack.length > 0
      ? `Undo last change (Z) — ${undoStack.length} step${undoStack.length === 1 ? "" : "s"}`
      : "Nothing to undo (Z)";
}

function cancelAutoCycle() {
  autoCycleEnabled = false;
  autoCycleTimer = 0;
}

function startShowcaseCycle(options = {}) {
  const { preserveOrbit = false } = options;
  autoCycleEnabled = true;
  autoCycleTimer = 0;
  if (preserveOrbit) {
    const idx = EXPLORE_CYCLE_ORDER.indexOf(state.exploreMode);
    exploreCycleIndex = idx >= 0 ? idx : 0;
  } else {
    exploreCycleIndex = 0;
    state.exploreMode = EXPLORE_CYCLE_ORDER[exploreCycleIndex];
    if (ui.exploreMode) ui.exploreMode.value = state.exploreMode;
  }
  const sceneIdx = SCENE_TYPE_ORDER.indexOf(state.randomSceneType);
  sceneTypeCycleIndex = sceneIdx >= 0 ? sceneIdx : 0;
  if (!walkerActive || !walkerHasSpawned) {
    if (walkerActive) walkerActive = false;
    setWalkerActive(true, { followCamera: false });
  }
  setAutoExplore(true);
}

function pushUndoSnapshot(snapshot = captureSnapshot()) {
  cancelAutoCycle();
  undoStack.push(snapshot);
  if (undoStack.length > MAX_UNDO) {
    undoStack.shift();
  }
  updateUndoUI();
}

function restoreSnapshot(snap) {
  // Rebuild staircases & blocks
  while (staircases.length > 0) {
    const s = staircases.pop();
    if (s.mesh) {
      staircasesRoot.remove(s.mesh);
      s.mesh.geometry.dispose();
    }
  }
  nextStairId = snap.nextStairId;
  for (const data of snap.staircases) {
    const item = { ...data, mesh: null };
    staircases.push(item);
    rebuildStairMesh(item);
  }
  selectedStairIds.clear();
  if (Array.isArray(snap.selectedStairIds)) {
    snap.selectedStairIds.forEach((id) => selectedStairIds.add(id));
  } else if (snap.selectedStairId != null) {
    selectedStairIds.add(snap.selectedStairId);
  }
  selectedStairId = snap.selectedStairId;
  updateSelectionVisuals();
  refreshStairUI();

  // Rebuild point lights
  while (pointLights.length > 0) {
    const l = pointLights.pop();
    lightsRoot.remove(l.rig);
    l.bulbMat.dispose();
    l.haloMat.dispose();
    l.ringMat.dispose();
    l.pointLight.dispose();
  }
  nextLightId = snap.nextLightId;
  for (const data of snap.pointLights) {
    const rig = new THREE.Group();
    rig.name = `point-light-${data.id}`;

    const pointLight = new THREE.PointLight(data.color, data.intensity, data.distance, 2);
    pointLight.castShadow = data.castShadows;
    pointLight.shadow.mapSize.set(1024, 1024);
    pointLight.shadow.bias = -0.0005;
    pointLight.shadow.normalBias = 0.02;
    rig.add(pointLight);

    const bulbMat = new THREE.MeshBasicMaterial({ color: data.color });
    const bulb = new THREE.Mesh(sharedBulbGeo, bulbMat);
    bulb.userData.lightId = data.id;
    rig.add(bulb);

    const haloMat = new THREE.SpriteMaterial({
      map: sharedGlowTexture,
      color: data.color,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    rig.add(halo);

    const ringMat = new THREE.MeshBasicMaterial({
      color: data.color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(sharedRingGeo, ringMat);
    rig.add(ring);

    lightsRoot.add(rig);

    const item = { ...data, rig, pointLight, bulb, bulbMat, halo, haloMat, ring, ringMat };
    pointLights.push(item);
    applyLightProps(item);
  }
  selectedLightId = snap.selectedLightId;
  updateLightSelectionVisuals();
  refreshLightUI();
}

function undoLast() {
  if (undoStack.length === 0) return;
  const snap = undoStack.pop();
  restoreSnapshot(snap);
  updateUndoUI();
}

function refreshStairUI() {
  const selCount = selectedStairIds.size;
  ui.stairCount.textContent =
    selCount > 1 ? `${selCount}/${staircases.length}` : String(staircases.length);
  ui.stairSelect.innerHTML = "";

  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent =
    selCount > 1 ? `— ${selCount} selected (Shift+Click to edit) —` : "— None selected —";
  if (selectedStairId == null) noneOpt.selected = true;
  ui.stairSelect.appendChild(noneOpt);

  for (const s of staircases) {
    const opt = document.createElement("option");
    opt.value = String(s.id);
    const marker = selectedStairIds.has(s.id) && selCount > 1 ? "✓ " : "";
    opt.textContent = `${marker}${s.name} (y: ${s.baseY.toFixed(1)} -> ${getStairTopY(s).toFixed(1)})`;
    if (s.id === selectedStairId) opt.selected = true;
    ui.stairSelect.appendChild(opt);
  }

  ui.deleteStair.textContent =
    selCount > 1 ? `Delete ${selCount} Selected` : "Delete Selected";

  const sel = getSelectedStair();
  const canAttachStair = !!sel && sel.type !== "pyramid" && !isHoleType(sel.type);
  ui.selectedControls.classList.toggle("hidden", !sel);
  ui.stairSelect.disabled = staircases.length === 0;
  ui.addTopStraight.disabled = !canAttachStair;
  ui.addTopLeft.disabled = !canAttachStair;
  ui.addTopRight.disabled = !canAttachStair;

  if (!sel) return;

  const isBlock = sel.type === "block";
  const isPyramid = sel.type === "pyramid" || sel.type === "inverted-pyramid";
  const isHole = isHoleType(sel.type);
  const isShape = isBlock || isPyramid || isHole;

  ui.baseYRow.classList.toggle("hidden", isBlock || isHole);
  ui.blockHeightRow.classList.toggle("hidden", !isShape);
  ui.blockWindowsRow.classList.toggle("hidden", !isBlock);
  ui.blockCutoutRow.classList.toggle("hidden", !isBlock);
  ui.stepsRow.classList.toggle("hidden", isShape);
  ui.solidBaseRow.classList.toggle("hidden", isShape);
  ui.heightLabel.firstChild.textContent = isHole
    ? "Hole depth "
    : isPyramid
    ? "Pyramid height "
    : "Block height ";
  ui.depthLabel.firstChild.textContent = isShape ? "Depth " : "Landing depth ";

  if (isBlock) {
    const maxW = sel.maxWindows ?? 0;
    const curW = Math.min(maxW, Math.max(0, sel.windowCount ?? 0));
    ui.blockWindows.max = String(maxW);
    ui.blockWindows.disabled = maxW === 0;
    ui.blockWindows.value = String(curW);
    ui.blockWindowsVal.textContent = `${curW}/${maxW}`;
    ui.blockCutout.checked = !!sel.hasCutout;
  }

  ui.selBaseInfo.textContent = sel.baseY.toFixed(2);
  ui.selTopInfo.textContent = getStairTopY(sel).toFixed(2);

  ui.stairBaseY.value = sel.baseY;
  ui.stairBaseYVal.textContent = sel.baseY.toFixed(1);
  ui.blockHeight.value = sel.height;
  ui.blockHeightVal.textContent = sel.height.toFixed(1);
  ui.stairX.value = sel.x;
  ui.stairXVal.textContent = sel.x.toFixed(1);
  ui.stairZ.value = sel.z;
  ui.stairZVal.textContent = sel.z.toFixed(1);
  ui.stairRotVal.textContent = `${sel.rotDeg}°`;
  ui.rotBtns.forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.rot) === sel.rotDeg);
  });
  ui.stairSteps.value = sel.steps;
  ui.stepsVal.textContent = String(sel.steps);
  ui.stairWidth.value = sel.width;
  ui.stairWidthVal.textContent = sel.width.toFixed(1);
  ui.stairLanding.value = sel.landing;
  ui.stairLandingVal.textContent = sel.landing.toFixed(1);
  ui.stairSolidBase.checked = sel.solidBase;
}

function refreshLightUI() {
  ui.lightCount.textContent = String(pointLights.length);
  ui.lightSelect.innerHTML = "";

  for (const item of pointLights) {
    const opt = document.createElement("option");
    opt.value = String(item.id);
    opt.textContent = `${item.name} (${item.intensity}, y:${item.y.toFixed(1)})`;
    if (item.id === selectedLightId) opt.selected = true;
    ui.lightSelect.appendChild(opt);
  }

  const sel = getSelectedLight();
  ui.selectedLightControls.classList.toggle("hidden", !sel);
  ui.lightSelect.disabled = pointLights.length === 0;
  if (!sel) return;

  ui.lightColor.value = sel.color;
  ui.lightIntensity.value = sel.intensity;
  ui.lightIntensityVal.textContent = String(Math.round(sel.intensity));
  ui.lightDistance.value = sel.distance;
  ui.lightDistanceVal.textContent = String(Math.round(sel.distance));
  ui.lightY.value = sel.y;
  ui.lightYVal.textContent = sel.y.toFixed(1);
  ui.lightX.value = sel.x;
  ui.lightXVal.textContent = sel.x.toFixed(1);
  ui.lightZ.value = sel.z;
  ui.lightZVal.textContent = sel.z.toFixed(1);
  ui.lightHover.checked = sel.hover;
  ui.lightShadows.checked = sel.castShadows;
}

function syncAtmosphereOutputs() {
  ui.newHeight.value = state.newHeight;
  ui.newHeightVal.textContent = state.newHeight.toFixed(1);
  ui.randomCount.value = state.randomSceneCount;
  ui.randomCountVal.textContent = String(state.randomSceneCount);
  ui.ambientIntensity.value = state.ambientIntensity;
  ui.ambientVal.textContent = state.ambientIntensity.toFixed(2);
  ui.starBrightness.value = state.starBrightness;
  ui.starVal.textContent = state.starBrightness.toFixed(2);
  ui.fogDensity.value = state.fogDensity;
  ui.fogVal.textContent = state.fogDensity.toFixed(3);
  ui.showMarkings.checked = state.showMarkings;
  ui.showForest.checked = state.showForest;
  ui.showGrid.checked = state.showGrid;
  if (ui.exploreMode) ui.exploreMode.value = state.exploreMode;
}

function applyAtmosphereState() {
  hemiLight.intensity = state.ambientIntensity;
  scene.fog.density = state.fogDensity;
  markingsGroup.visible = state.showMarkings;
  forestGroup.visible = state.showForest;
  gridHelper.visible = state.showGrid;
  syncAtmosphereOutputs();
}

// Panel collapse
ui.togglePanel.addEventListener("click", () => {
  const collapsed = ui.panel.classList.toggle("collapsed");
  ui.togglePanel.innerHTML = collapsed ? "+" : "&minus;";
});

ui.randomScene.addEventListener("click", () => generateRandomScene(true));
ui.randomSceneType.addEventListener("change", (e) => {
  state.randomSceneType = e.target.value;
  generateRandomScene(true);
});
ui.randomCount.addEventListener("input", (e) => {
  state.randomSceneCount = Number(e.target.value);
  ui.randomCountVal.textContent = String(state.randomSceneCount);
});

function refreshExploreBounds() {
  if (staircases.length === 0) {
    exploreCenter.set(0, 1.5, 0);
    exploreBaseRadius = 14;
    return;
  }
  const box = new THREE.Box3().setFromObject(staircasesRoot);
  if (box.isEmpty()) {
    exploreCenter.set(0, 1.5, 0);
    exploreBaseRadius = 14;
    return;
  }
  const size = new THREE.Vector3();
  box.getCenter(exploreCenter);
  box.getSize(size);
  exploreCenter.y = Math.max(1.2, exploreCenter.y * 0.85);
  const maxSpan = Math.max(size.x, size.z, size.y * 1.4, 8);
  exploreBaseRadius = THREE.MathUtils.clamp(maxSpan * 1.12, 11, 28);
}

function setAutoExplore(enabled) {
  autoExplore = enabled;
  ui.autoExplore.classList.toggle("active", enabled);
  ui.autoExplore.textContent = enabled ? "Stop" : "Explore";
  if (enabled) {
    if (!walkerActive || !walkerHasSpawned) {
      if (walkerActive) walkerActive = false;
      setWalkerActive(true, { followCamera: false });
    }
    if (walkerFirstPerson) setWalkerFirstPerson(false);
    if (walkerFollowCamera) walkerFollowCamera = false;
    refreshExploreBounds();
    // Seed angle from current camera position so motion starts smoothly with no jump
    const dx = camera.position.x - exploreCenter.x;
    const dz = camera.position.z - exploreCenter.z;
    exploreAngle = Math.atan2(dx, dz);
    exploreTime = 0;
  }
}

function toggleExploreMode() {
  if (autoExplore) {
    cancelAutoCycle();
    setAutoExplore(false);
  } else {
    startShowcaseCycle({ preserveOrbit: true });
  }
}

ui.autoExplore.addEventListener("click", () => {
  toggleExploreMode();
});
ui.exploreMode.addEventListener("change", (e) => {
  state.exploreMode = e.target.value;
  exploreCycleIndex = Math.max(0, EXPLORE_CYCLE_ORDER.indexOf(state.exploreMode));
  if (!autoExplore) {
    startShowcaseCycle({ preserveOrbit: true });
  }
});
let userCameraHold = false;
let userCameraHoldTimer = 0;

controls.addEventListener("start", () => {
  // Yield camera control briefly while the user peeks around with the trackpad/mouse,
  // without killing Explore, Walker, or the automatic showcase cycle.
  userCameraHold = true;
  userCameraHoldTimer = 0;
});
controls.addEventListener("end", () => {
  userCameraHold = false;
  userCameraHoldTimer = 3.5;
});

// ---------------------------------------------------------------------------
// Walker Figure (Strolls Plaza, Climbs Stairs, Optional Camera Follow)
// ---------------------------------------------------------------------------
let walkerActive = false;
let walkerFollowCamera = false;
const walkerQueue = [];
const walkerTarget = new THREE.Vector3();
const walkerHeading = { yaw: 0 };
let walkerWalkPhase = 0;
let walkerPauseTimer = 0;
let walkerBlockedTimer = 0;
let walkerCamAngleOffset = 0.35;
let walkerCamYaw = 0;
let walkerCamHeightOffset = 0;
let walkerCamBlockedTimer = 0;
let walkerCamGoalYaw = 0;
let walkerCamGoalHeight = 0;
let walkerManualMode = false;
let walkerFirstPerson = false;
let walkerPitch = -0.04;
let walkerVelY = 0;
let walkerGrounded = true;
const WALKER_JUMP_VELOCITY = 6.2;
const WALKER_GRAVITY = 15.5;
const WALKER_BOOST_ACCEL = 22.0;
const WALKER_MAX_RISE_SPEED = 9.5;
let walkerSpaceHeld = false;
let walkerAirSpeed = 2.45;
let fpvLookDragging = false;
let fpvLastMouseX = 0;
let fpvLastMouseY = 0;
let fpvSmoothYaw = 0;
let fpvSmoothY = 0;
let fpvSmoothInitialized = false;
const walkerKeys = {
  up: false,
  down: false,
  left: false,
  right: false,
  strafeLeft: false,
  strafeRight: false,
  run: false,
};
const walkerManualForward = new THREE.Vector3();
const walkerManualRight = new THREE.Vector3();
const walkerManualMove = new THREE.Vector3();
const walkerDownRay = new THREE.Raycaster();
const walkerRayOrigin = new THREE.Vector3();
const walkerDownDir = new THREE.Vector3(0, -1, 0);
const walkerWallRay = new THREE.Raycaster();
const walkerWallDir = new THREE.Vector3();
const walkerDesiredCamPos = new THREE.Vector3();
const walkerDesiredTarget = new THREE.Vector3();
const walkerOcclusionRay = new THREE.Raycaster();
const walkerRayDir = new THREE.Vector3();
const walkerCandidatePos = new THREE.Vector3();

function isCameraLineClear(fromPoint, toPoint) {
  walkerRayDir.subVectors(toPoint, fromPoint);
  const dist = walkerRayDir.length();
  if (dist < 0.01) return true;
  walkerRayDir.divideScalar(dist);
  walkerOcclusionRay.set(fromPoint, walkerRayDir);
  walkerOcclusionRay.near = 0.2;
  walkerOcclusionRay.far = dist - 0.15;
  return walkerOcclusionRay.intersectObjects(staircasesRoot.children, false).length === 0;
}

function findUnobstructedCameraPos(walkerFocus, baseYaw, dist, height) {
  // Try the preferred trailing offset first, then sweep around/above to dodge blocks/stairs
  const angleCandidates = [0, 0.55, -0.55, 1.15, -1.15, 1.8, -1.8, 2.5, -2.5, Math.PI];
  const heightOffsets = [0, 1.8, 3.6];

  for (const hOff of heightOffsets) {
    for (const aOff of angleCandidates) {
      const yaw = baseYaw + aOff;
      walkerCandidatePos.set(
        walkerFocus.x + Math.sin(yaw) * dist,
        Math.max(1.2, walkerFocus.y - 1.25 + height + hOff),
        walkerFocus.z + Math.cos(yaw) * dist
      );
      if (isCameraLineClear(walkerFocus, walkerCandidatePos)) {
        return { pos: walkerCandidatePos, angleOffsetDelta: aOff };
      }
    }
  }

  // Fallback for tight corners: pull the camera straight in front of the nearest hit
  const fallbackYaw = baseYaw;
  walkerCandidatePos.set(
    walkerFocus.x + Math.sin(fallbackYaw) * dist,
    Math.max(1.2, walkerFocus.y - 1.25 + height),
    walkerFocus.z + Math.cos(fallbackYaw) * dist
  );
  walkerRayDir.subVectors(walkerCandidatePos, walkerFocus).normalize();
  walkerOcclusionRay.set(walkerFocus, walkerRayDir);
  walkerOcclusionRay.near = 0.2;
  walkerOcclusionRay.far = dist;
  const hits = walkerOcclusionRay.intersectObjects(staircasesRoot.children, false);
  if (hits.length > 0) {
    const safeDist = Math.max(1.8, hits[0].distance - 0.55);
    walkerCandidatePos.copy(walkerFocus).addScaledVector(walkerRayDir, safeDist);
    walkerCandidatePos.y = Math.max(1.2, walkerCandidatePos.y);
  }
  return { pos: walkerCandidatePos, angleOffsetDelta: 0 };
}

function createTriangularDipyramidGeometry(radius = 0.44, halfHeight = 0.72) {
  // Equilateral triangle equator in XZ plane + top and bottom apexes (6 crisp flat faces)
  const v0 = [radius * Math.cos(0), 0, radius * Math.sin(0)];
  const v1 = [radius * Math.cos((Math.PI * 2) / 3), 0, radius * Math.sin((Math.PI * 2) / 3)];
  const v2 = [radius * Math.cos((Math.PI * 4) / 3), 0, radius * Math.sin((Math.PI * 4) / 3)];
  const top = [0, halfHeight, 0];
  const bottom = [0, -halfHeight, 0];

  const positions = new Float32Array([
    // Upper 3 faces (CCW from outside)
    ...v0, ...top, ...v1,
    ...v1, ...top, ...v2,
    ...v2, ...top, ...v0,
    // Lower 3 faces (CCW from outside)
    ...v1, ...bottom, ...v0,
    ...v2, ...bottom, ...v1,
    ...v0, ...bottom, ...v2,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function createWalker() {
  const root = new THREE.Group();
  root.name = "scene-walker";

  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 1.12, 0);

  const geo = createTriangularDipyramidGeometry(0.42, 0.72);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: "#dce8f5",
    emissive: "#6ea8c9",
    emissiveIntensity: 0.28,
    roughness: 0.35,
    metalness: 0.3,
    flatShading: true,
  });
  const body = new THREE.Mesh(geo, bodyMat);
  body.castShadow = true;
  body.receiveShadow = true;
  bodyPivot.add(body);

  // Crisp glowing geometric edges so the silhouette pops against the dark sky
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo),
    new THREE.LineBasicMaterial({ color: "#ffe6b8", transparent: true, opacity: 0.85 })
  );
  bodyPivot.add(edges);

  root.add(bodyPivot);

  // Subtle forward direction chevron (visible during manual steering so heading is unmistakable)
  const dirConeGeo = new THREE.ConeGeometry(0.11, 0.28, 4);
  dirConeGeo.rotateX(Math.PI / 2); // Point tip along +Z
  const dirConeMat = new THREE.MeshBasicMaterial({
    color: "#ffe6b8",
    transparent: true,
    opacity: 0.9,
  });
  const dirPointer = new THREE.Mesh(dirConeGeo, dirConeMat);
  dirPointer.position.set(0, 1.12, 0.72);
  dirPointer.visible = false;
  root.add(dirPointer);

  // Subtle personal lantern light so the dipyramid softly lights nearby concrete steps
  const lamp = new THREE.PointLight("#ffe1ae", 7.5, 6.5, 2);
  lamp.position.set(0, 1.15, 0.35);
  lamp.castShadow = false;
  root.add(lamp);

  root.visible = false;
  scene.add(root);

  return { root, bodyPivot, dirPointer };
}

const walker = createWalker();

function getHoleSurfaceYAt(x, z) {
  for (const s of staircases) {
    if (!isHoleType(s.type)) continue;
    const dx = x - s.x;
    const dz = z - s.z;
    const rad = THREE.MathUtils.degToRad(-s.rotDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const lx = dx * cos + dz * sin;
    const lz = -dx * sin + dz * cos;
    const hw = s.width / 2;
    if (lx >= -hw && lx <= hw && lz >= -s.landing && lz <= 0) {
      if (s.type === "block-hole") {
        return -s.height;
      }
      // Pyramid hole: linear slope from 0 at rim down to -s.height at center apex
      const tx = Math.abs(lx) / hw;
      const tz = Math.abs(lz + s.landing / 2) / (s.landing / 2);
      const t = Math.min(1, Math.max(tx, tz));
      return -s.height * (1 - t);
    }
  }
  return null;
}

function sampleWalkSurface(x, z, currentY) {
  // Check if directly over an illuminated hole so the walker falls down into it
  const holeY = currentY <= 0.65 ? getHoleSurfaceYAt(x, z) : null;
  if (holeY !== null) {
    return holeY;
  }

  walkerRayOrigin.set(x, currentY + 0.85, z);
  walkerDownRay.set(walkerRayOrigin, walkerDownDir);
  walkerDownRay.far = currentY + 12.0;

  const targets = [floorMesh, ...staircasesRoot.children];
  const hits = walkerDownRay.intersectObjects(targets, false);
  if (hits.length === 0) return null;
  return hits[0].point.y;
}

function getStairLocalWorldPoint(stair, lx, lz) {
  const rad = THREE.MathUtils.degToRad(stair.rotDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return new THREE.Vector3(
    stair.x + lx * cos + lz * sin,
    stair.baseY,
    stair.z - lx * sin + lz * cos
  );
}

// ---------------------------------------------------------------------------
// Walker Navigation Grid (BFS Shortest-Path & Full-Coverage Explorer)
// ---------------------------------------------------------------------------
const NAV_CELL_SIZE = 0.9;
let walkerNavDirty = true;
let walkerNav = null;
const walkerVisited = new Set();
const walkerBlockedCells = new Set();
const walkerNormalMat = new THREE.Matrix3();
const walkerHitNormal = new THREE.Vector3();
const walkerProgressPos = new THREE.Vector3();
const walkerAnchorPos = new THREE.Vector3();
let walkerStuckTimer = 0;
let walkerStuckCount = 0;

function markWalkerNavDirty() {
  walkerNavDirty = true;
}

function isPointOverHole(x, z, pad = 0.25) {
  for (const s of staircases) {
    if (!isHoleType(s.type)) continue;
    const dx = x - s.x;
    const dz = z - s.z;
    const rad = THREE.MathUtils.degToRad(-s.rotDeg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const lx = dx * cos + dz * sin;
    const lz = -dx * sin + dz * cos;
    if (
      lx >= -s.width / 2 - pad &&
      lx <= s.width / 2 + pad &&
      lz >= -s.landing - pad &&
      lz <= pad
    ) {
      return true;
    }
  }
  return false;
}

function sampleNavCell(x, z) {
  if (isPointOverHole(x, z, 0.2)) {
    return { y: -1, walkable: false };
  }
  walkerRayOrigin.set(x, 40, z);
  walkerDownRay.set(walkerRayOrigin, walkerDownDir);
  walkerDownRay.far = 45;
  const targets = [floorMesh, ...staircasesRoot.children];
  const hits = walkerDownRay.intersectObjects(targets, false);
  if (hits.length === 0) return null;

  const hit = hits[0];
  let normalY = 1;
  if (hit.face) {
    walkerNormalMat.getNormalMatrix(hit.object.matrixWorld);
    walkerHitNormal.copy(hit.face.normal).applyMatrix3(walkerNormalMat).normalize();
    normalY = walkerHitNormal.y;
  }

  return { y: hit.point.y, walkable: normalY > 0.72 };
}

function buildWalkerNavGrid() {
  const box = new THREE.Box3();
  if (staircases.length > 0) {
    box.setFromObject(staircasesRoot);
  }
  const pad = 2.6;
  const minX = THREE.MathUtils.clamp((box.isEmpty() ? -7 : box.min.x) - pad, -22, 18);
  const maxX = THREE.MathUtils.clamp((box.isEmpty() ? 7 : box.max.x) + pad, -18, 22);
  const minZ = THREE.MathUtils.clamp((box.isEmpty() ? -7 : box.min.z) - pad, -22, 18);
  const maxZ = THREE.MathUtils.clamp((box.isEmpty() ? 7 : box.max.z) + pad, -18, 22);

  const cols = Math.max(4, Math.ceil((maxX - minX) / NAV_CELL_SIZE));
  const rows = Math.max(4, Math.ceil((maxZ - minZ) / NAV_CELL_SIZE));
  const cells = new Array(cols * rows);

  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const wx = minX + (ix + 0.5) * NAV_CELL_SIZE;
      const wz = minZ + (iz + 0.5) * NAV_CELL_SIZE;
      const sample = sampleNavCell(wx, wz);
      cells[iz * cols + ix] = sample
        ? { ix, iz, x: wx, z: wz, y: sample.y, walkable: sample.walkable, wallDist: 2 }
        : { ix, iz, x: wx, z: wz, y: 0, walkable: false, wallDist: 0 };
    }
  }

  // Compute wall clearance (0 = next to sheer wall/unwalkable, 1 = one cell out, 2 = wide open)
  const ortho = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (!c.walkable) {
      c.wallDist = 0;
      continue;
    }
    let touchesWall = false;
    for (const [dx, dz] of ortho) {
      const nx = c.ix + dx;
      const nz = c.iz + dz;
      if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) {
        touchesWall = true;
        break;
      }
      const nb = cells[nz * cols + nx];
      if (!nb.walkable || Math.abs(nb.y - c.y) > 0.62) {
        touchesWall = true;
        break;
      }
    }
    c.wallDist = touchesWall ? 0 : 1;
  }
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (c.wallDist !== 1) continue;
    let nearZero = false;
    for (const [dx, dz] of ortho) {
      const nx = c.ix + dx;
      const nz = c.iz + dz;
      if (nx >= 0 && nx < cols && nz >= 0 && nz < rows) {
        if (cells[nz * cols + nx].wallDist === 0) {
          nearZero = true;
          break;
        }
      }
    }
    if (!nearZero) c.wallDist = 2;
  }

  walkerNav = { minX, minZ, cols, rows, cells };
  walkerNavDirty = false;
}

function ensureWalkerNav() {
  if (walkerNavDirty || !walkerNav) {
    buildWalkerNavGrid();
    walkerVisited.clear();
    walkerBlockedCells.clear();
  }
}

function worldToNavIdx(x, z) {
  if (!walkerNav) return -1;
  const ix = THREE.MathUtils.clamp(
    Math.floor((x - walkerNav.minX) / NAV_CELL_SIZE),
    0,
    walkerNav.cols - 1
  );
  const iz = THREE.MathUtils.clamp(
    Math.floor((z - walkerNav.minZ) / NAV_CELL_SIZE),
    0,
    walkerNav.rows - 1
  );
  return iz * walkerNav.cols + ix;
}

function markCellAreaVisited(x, z) {
  if (!walkerNav) return;
  const cIdx = worldToNavIdx(x, z);
  if (cIdx < 0) return;
  const cell = walkerNav.cells[cIdx];
  const { cols, rows } = walkerNav;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cell.ix + dx;
      const nz = cell.iz + dz;
      if (nx >= 0 && nx < cols && nz >= 0 && nz < rows) {
        walkerVisited.add(nz * cols + nx);
      }
    }
  }
}

function scoreInterestCell(cell, bfsDist) {
  let score = 0;

  // Strongly favor elevated stair treads & high landings for dramatic climbs
  if (cell.y > 0.2) {
    score += 3.0 + cell.y * 2.2;
  }

  // Favor pools of light directly beneath hovering point lights
  for (const light of pointLights) {
    const ld = Math.hypot(cell.x - light.x, cell.z - light.z);
    if (ld < 4.5) {
      score += (1 - ld / 4.5) * 4.5;
    }
  }

  // Favor strolling close to pyramids, inverted pyramids, and monolith towers (scenic perimeter)
  for (const obj of staircases) {
    if (obj.type !== "block" && obj.type !== "pyramid" && obj.type !== "inverted-pyramid") continue;
    const od = Math.hypot(cell.x - obj.x, cell.z - obj.z);
    if (od >= 1.2 && od <= 3.6) {
      score += obj.type === "pyramid" || obj.type === "inverted-pyramid" ? 3.2 : 2.2;
    }
  }

  // Strongly encourage meaningful journeys across the scene instead of hopping a few steps away
  if (bfsDist < 5) {
    score -= 6.0;
  } else if (bfsDist < 8) {
    score -= 1.8;
  } else {
    score -= (bfsDist - 8) * 0.1;
  }

  // Slight organic variation so each tour feels fresh
  score += Math.random() * 1.4;
  return score;
}

function findNearestOpenCellIdx(fromIdx) {
  const { cols, rows, cells } = walkerNav;
  const origin = cells[fromIdx];
  let bestIdx = -1;
  let bestDistSq = Infinity;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (!c.walkable) continue;
    const dx = c.ix - origin.ix;
    const dz = c.iz - origin.iz;
    const dSq = dx * dx + dz * dz;
    // Prefer slightly open cells when recovering
    const bias = c.wallDist >= 1 ? 0 : 1.5;
    if (dSq + bias < bestDistSq) {
      bestDistSq = dSq + bias;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function findNearestUnvisitedPath(startX, startZ, allowReset = true) {
  ensureWalkerNav();
  const { cols, rows, cells } = walkerNav;
  let startIdx = worldToNavIdx(startX, startZ);
  if (startIdx < 0) return [];

  // If the walker's current cell is non-walkable (e.g., clipped beside a wall after editing),
  // snap the search origin to the nearest walkable cell so planning never returns empty.
  if (!cells[startIdx].walkable) {
    const recoveryIdx = findNearestOpenCellIdx(startIdx);
    if (recoveryIdx === -1) return [];
    startIdx = recoveryIdx;
  }

  // Cost-aware Dijkstra: penalizes wall-hugging cells so paths naturally glide
  // through open aisles and stair centers instead of scraping along walls.
  const cost = new Float32Array(cells.length);
  cost.fill(Infinity);
  const parent = new Int32Array(cells.length);
  parent.fill(-1);
  const settled = new Uint8Array(cells.length);
  const open = [startIdx];
  cost[startIdx] = 0;

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  let targetIdx = -1;
  let bestScore = -Infinity;
  let bestHighIdx = -1;
  let maxUnvisitedY = 0.25;
  let bestHighCost = Infinity;
  let hasUnvisitedHighlight = false;

  while (open.length > 0) {
    // Pop lowest-cost node (grid is small, <1200 cells)
    let bestPos = 0;
    let bestVal = cost[open[0]];
    for (let i = 1; i < open.length; i++) {
      const v = cost[open[i]];
      if (v < bestVal) {
        bestVal = v;
        bestPos = i;
      }
    }
    const curIdx = open[bestPos];
    open[bestPos] = open[open.length - 1];
    open.pop();

    if (settled[curIdx]) continue;
    settled[curIdx] = 1;

    const cur = cells[curIdx];
    const curCost = cost[curIdx];

    if (curIdx !== startIdx && cur.walkable && !walkerVisited.has(curIdx) && !walkerBlockedCells.has(curIdx)) {
      // Highest priority: climb to the highest reachable unvisited point first,
      // adding slight tie-break randomness so each run picks a fresh path among peaks.
      const tieScore = curCost + Math.random() * 2.5;
      if (cur.y > maxUnvisitedY + 0.15) {
        maxUnvisitedY = cur.y;
        bestHighIdx = curIdx;
        bestHighCost = tieScore;
      } else if (cur.y >= maxUnvisitedY - 0.15 && maxUnvisitedY > 0.25 && tieScore < bestHighCost) {
        bestHighIdx = curIdx;
        bestHighCost = tieScore;
      }

      const s = scoreInterestCell(cur, curCost);
      // Track whether any interesting area (stairs, light pool, or landmark perimeter) remains
      if (cur.y > 0.2 || s > 2.2) hasUnvisitedHighlight = true;
      // Slight preference for destinations with breathing room off walls
      const clearanceBonus = cur.wallDist >= 2 ? 1.5 : cur.wallDist === 1 ? 0.5 : -2.0;
      if (s + clearanceBonus > bestScore) {
        bestScore = s + clearanceBonus;
        targetIdx = curIdx;
      }
    }

    for (const [dx, dz] of dirs) {
      const nx = cur.ix + dx;
      const nz = cur.iz + dz;
      if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) continue;
      const nIdx = nz * cols + nx;
      if (settled[nIdx] || walkerBlockedCells.has(nIdx)) continue;
      const nb = cells[nIdx];
      if (!nb.walkable) continue;
      const deltaY = nb.y - cur.y;
      // Allow normal stairs (<= 0.62m), autonomous jumps up onto blocks/ledges/inverted pyramids (<= 5.5m),
      // and drop-downs off high structures of any height so the walker is never stranded.
      if (deltaY > 5.5) continue;

      // Extra cost for cells hugging sheer walls on the floor so routes steer clear,
      // plus a mild jump/drop penalty so stairs remain preferred when conveniently nearby.
      const jumpPenalty =
        deltaY > 0.62
          ? 1.8 + deltaY * 0.45
          : deltaY < -0.9
          ? 0.6 + Math.min(2.4, (-deltaY - 0.9) * 0.25)
          : 0;
      const wallPenalty =
        nb.y < 0.15
          ? nb.wallDist === 0
            ? 3.8
            : nb.wallDist === 1
            ? 0.9
            : 0
          : 0;
      const nextCost = curCost + 1 + wallPenalty + jumpPenalty;
      if (nextCost < cost[nIdx]) {
        cost[nIdx] = nextCost;
        parent[nIdx] = curIdx;
        open.push(nIdx);
      }
    }

    // Also allow direct rooftop/gap leaps between nearby elevated structures (such as
    // jumping from one inverted pyramid top to another if it is close enough).
    if (cur.y >= 1.5) {
      const leapDirs = [
        [1, 0], [-1, 0], [0, 1], [0, -1],
        [1, 1], [1, -1], [-1, 1], [-1, -1],
      ];
      for (const [dx, dz] of leapDirs) {
        for (let step = 2; step <= 5; step++) {
          const nx = cur.ix + dx * step;
          const nz = cur.iz + dz * step;
          if (nx < 0 || nx >= cols || nz < 0 || nz >= rows) break;
          const nIdx = nz * cols + nx;
          if (settled[nIdx] || walkerBlockedCells.has(nIdx)) continue;
          const nb = cells[nIdx];
          if (!nb.walkable || nb.y < 1.5) continue;
          const gapDist = Math.hypot(dx * step, dz * step) * NAV_CELL_SIZE;
          if (gapDist > 4.9) break;
          const deltaY = nb.y - cur.y;
          if (Math.abs(deltaY) > 3.5) continue;
          const leapCost = curCost + 2.0 + gapDist * 0.6 + Math.max(0, deltaY) * 0.45;
          if (leapCost < cost[nIdx]) {
            cost[nIdx] = leapCost;
            parent[nIdx] = curIdx;
            open.push(nIdx);
          }
          break;
        }
      }
    }
  }

  // Strict top priority: route to the highest reachable unvisited point if one exists
  if (bestHighIdx !== -1) {
    targetIdx = bestHighIdx;
  }

  // Reset visited history once all interesting spots (stairs, lights, landmarks) are covered,
  // keeping the immediate spot around the walker marked so it departs to a new area.
  if (allowReset && (targetIdx === -1 || (!hasUnvisitedHighlight && walkerVisited.size > 0))) {
    walkerVisited.clear();
    walkerBlockedCells.clear();
    markCellAreaVisited(startX, startZ);
    return findNearestUnvisitedPath(startX, startZ, false);
  }
  if (targetIdx === -1) return [];

  // Reconstruct full cell-by-cell path so turns never cut corners into blocks
  const path = [];
  let trace = targetIdx;
  while (trace !== -1 && trace !== startIdx) {
    const c = cells[trace];
    path.push(new THREE.Vector3(c.x, c.y, c.z));
    trace = parent[trace];
  }
  path.reverse();
  return path;
}

function enqueueNextWalkerRoute() {
  const pos = walker.root.position;
  const path = findNearestUnvisitedPath(pos.x, pos.z);
  if (path.length > 0) {
    walkerQueue.push(...path);
    return;
  }

  // Safe fallback if scene is empty or completely unreachable
  const theta = randRange(0, Math.PI * 2);
  const radius = randRange(2.8, 9.0);
  walkerQueue.push(new THREE.Vector3(Math.cos(theta) * radius, 0, Math.sin(theta) * radius));
}

function advanceWalkerTarget() {
  if (walkerQueue.length === 0) enqueueNextWalkerRoute();
  const next = walkerQueue.shift();
  walkerTarget.copy(next);
}

function findOpenRespawnCell() {
  ensureWalkerNav();
  const { cells } = walkerNav;
  // Prefer wide-open ground/low cells first so spawns & recoveries don't drop the walker on tall isolated tops
  for (const maxY of [1.2, Infinity]) {
    for (const minClearance of [2, 1, 0]) {
      const candidates = cells.filter((c) => c.walkable && c.y <= maxY && c.wallDist >= minClearance);
      if (candidates.length > 0) {
        return pickRandom(candidates);
      }
    }
  }
  return null;
}

function respawnWalkerInOpenSpace() {
  const openCell = findOpenRespawnCell();
  walkerQueue.length = 0;
  walkerBlockedCells.clear();
  walkerPauseTimer = 0;
  walkerBlockedTimer = 0;
  walkerStuckTimer = 0;
  walkerStuckCount = 0;

  if (openCell) {
    walker.root.position.set(openCell.x, openCell.y, openCell.z);
  } else {
    walker.root.position.set(0, 0, 12);
  }

  walkerProgressPos.copy(walker.root.position);
  walkerAnchorPos.copy(walker.root.position);
  markCellAreaVisited(walker.root.position.x, walker.root.position.z);
  enqueueNextWalkerRoute();
  advanceWalkerTarget();
}

function setWalkerFirstPerson(enabled) {
  if (enabled) {
    cancelAutoCycle();
    if (autoExplore) setAutoExplore(false);
    if (!walkerActive) {
      setWalkerActive(true);
    }
    walkerFirstPerson = true;
    walkerFollowCamera = false;
    walkerPitch = -0.04;
    fpvSmoothYaw = walkerHeading.yaw;
    fpvSmoothY = walker.root.position.y + 1.42;
    fpvSmoothInitialized = true;
    controls.enabled = false;
    walker.bodyPivot.visible = false;
    walker.dirPointer.visible = false;
    ui.toggleFpv.classList.add("active");
    ui.toggleFpv.textContent = "Exit 1st Person (F)";
    if (ui.hudHint) {
      ui.hudHint.textContent =
        "W/S or ↑/↓ move · A/D strafe · ←/→ turn · Space jump · Shift run · Drag look · F exit";
    }
  } else {
    if (!walkerFirstPerson) return;
    walkerFirstPerson = false;
    fpvLookDragging = false;
    controls.enabled = true;
    walker.bodyPivot.visible = true;
    ui.toggleFpv.classList.remove("active");
    ui.toggleFpv.textContent = "1st Person (F)";
    if (ui.hudHint) {
      ui.hudHint.textContent =
        "↑/↓ move · ←/→ turn · F 1st-person · W walker · O explore · P pause";
    }
    if (walkerActive) {
      walkerFollowCamera = true;
      // Place camera cleanly behind the walker on exit so it's not stuck at eye position
      const backYaw = walkerHeading.yaw + Math.PI;
      const p = walker.root.position;
      camera.position.set(p.x + Math.sin(backYaw) * 6.8, p.y + 3.8, p.z + Math.cos(backYaw) * 6.8);
      controls.target.set(p.x, p.y + 1.2, p.z);
      walkerCamYaw = backYaw;
      walkerCamGoalYaw = backYaw;
      controls.update();
    }
  }
}

function setPaused(paused) {
  isPaused = paused;
  if (ui.togglePause) {
    ui.togglePause.classList.toggle("active", paused);
    ui.togglePause.textContent = paused ? "Resume (P)" : "Pause (P)";
  }
  if (ui.pauseBadge) {
    ui.pauseBadge.classList.toggle("hidden", !paused);
  }
}

if (ui.togglePause) {
  ui.togglePause.addEventListener("click", () => setPaused(!isPaused));
}
if (ui.pauseBadge) {
  ui.pauseBadge.addEventListener("click", () => setPaused(false));
}

ui.toggleFpv.addEventListener("click", () => setWalkerFirstPerson(!walkerFirstPerson));

let walkerHasSpawned = false;

function setWalkerActive(enabled, options = {}) {
  const { followCamera = true } = options;
  if (!enabled) {
    if (walkerFirstPerson) setWalkerFirstPerson(false);
    walkerActive = false;
    walkerFollowCamera = false;
    walkerManualMode = false;
    walkerKeys.up = false;
    walkerKeys.down = false;
    walkerKeys.left = false;
    walkerKeys.right = false;
    walkerKeys.strafeLeft = false;
    walkerKeys.strafeRight = false;
    walkerKeys.run = false;
    walkerSpaceHeld = false;
    walker.root.visible = false;
    ui.toggleWalker.classList.remove("active");
    ui.toggleWalker.textContent = "Walker";
    return;
  }

  if (enabled) {
    if (followCamera && autoExplore) setAutoExplore(false);
    // If the walker is already strolling (e.g. from global Explore view), smoothly
    // re-attach the follow camera instead of teleporting it back to spawn.
    if (walkerActive) {
      if (followCamera) {
        walkerManualMode = false;
        walkerFollowCamera = true;
        walkerCamGoalYaw = walkerCamYaw;
      }
      return;
    }
    walkerActive = true;
    walkerManualMode = false;
    walker.root.visible = true;
    ui.toggleWalker.classList.add("active");
    ui.toggleWalker.textContent = "Stop Walk";
    walkerQueue.length = 0;
    walkerPauseTimer = 0;
    walkerBlockedTimer = 0;
    walkerStuckTimer = 0;
    walkerStuckCount = 0;
    walkerVelY = 0;
    walkerGrounded = true;

    let startX = walker.root.position.x;
    let startZ = walker.root.position.z;
    let startYaw = walkerHeading.yaw;

    // Only pick a fresh spawn the first time in a scene (or after clearing/generating);
    // otherwise resume right where the walker left off instead of resetting every time.
    if (!walkerHasSpawned) {
      walkerNavDirty = true;
      walkerVisited.clear();
      walkerBlockedCells.clear();
      ensureWalkerNav();

      const groundStairs = staircases.filter((s) => s.type === "stair" && s.baseY < 0.25);
      if (groundStairs.length > 0 && Math.random() < 0.65) {
        const chosen = pickRandom(groundStairs);
        const p = getStairLocalWorldPoint(chosen, 0, 1.4);
        startX = p.x;
        startZ = p.z;
        startYaw = THREE.MathUtils.degToRad(chosen.rotDeg) + Math.PI;
      } else {
        const openCell = findOpenRespawnCell();
        if (openCell) {
          startX = openCell.x;
          startZ = openCell.z;
        }
        startYaw = randRange(0, Math.PI * 2);
      }
      walkerHasSpawned = true;
    }

    const groundY = sampleWalkSurface(startX, startZ, walker.root.position.y) ?? 0;
    walker.root.position.set(startX, groundY, startZ);
    walkerProgressPos.copy(walker.root.position);
    walkerAnchorPos.copy(walker.root.position);
    walkerHeading.yaw = startYaw;
    walker.root.rotation.y = startYaw;
    walkerCamYaw = startYaw + Math.PI + walkerCamAngleOffset;
    walkerCamGoalYaw = walkerCamYaw;
    walkerCamHeightOffset = 0;
    walkerCamGoalHeight = 0;
    walkerCamBlockedTimer = 0;
    walkerFollowCamera = followCamera;
    ensureWalkerNav();
    markCellAreaVisited(startX, startZ);
    advanceWalkerTarget();
  }
}

ui.toggleWalker.addEventListener("click", () => {
  cancelAutoCycle();
  setWalkerActive(!walkerActive);
});

function isAirStepClear(fromPos, yaw, stepDist) {
  const clearRadius = 0.38;
  walkerWallDir.set(Math.sin(yaw), 0, Math.cos(yaw));
  walkerRayOrigin.set(fromPos.x, fromPos.y + 0.65, fromPos.z);
  walkerWallRay.set(walkerRayOrigin, walkerWallDir);
  walkerWallRay.near = 0.05;
  walkerWallRay.far = stepDist + clearRadius;
  const wallHits = walkerWallRay.intersectObjects(staircasesRoot.children, false);
  if (wallHits.length > 0) {
    const hitObj = wallHits[0].object;
    const hitItem =
      hitObj && hitObj.userData
        ? staircases.find((s) => s.id === hitObj.userData.stairId)
        : null;
    if (!hitItem || hitItem.type !== "pyramid-hole") {
      return false;
    }
  }
  return true;
}

function isStepClearOfWalls(fromPos, yaw, stepDist) {
  const clearRadius = 0.42;
  const moveX = Math.sin(yaw);
  const moveZ = Math.cos(yaw);

  // Compact body-radius safety ray (trusts the clearance-aware nav path instead of fighting walls)
  walkerWallDir.set(moveX, 0, moveZ);
  walkerRayOrigin.set(fromPos.x, fromPos.y + 0.85, fromPos.z);
  walkerWallRay.set(walkerRayOrigin, walkerWallDir);
  walkerWallRay.near = 0.05;
  walkerWallRay.far = stepDist + clearRadius;
  const wallHits = walkerWallRay.intersectObjects(staircasesRoot.children, false);
  if (wallHits.length > 0) {
    // Allow climbing slopes inside pyramid holes; block vertical walls
    const hit = wallHits[0];
    const hitObj = hit.object;
    const hitItem = hitObj && hitObj.userData ? staircases.find((s) => s.id === hitObj.userData.stairId) : null;
    if (!hitItem || hitItem.type !== "pyramid-hole") {
      return { ok: false, surfaceY: null };
    }
  }

  // Foot-level surface check: allow stepping up stairs (<= 0.56m), block sheer walls
  const nextX = fromPos.x + moveX * stepDist;
  const nextZ = fromPos.z + moveZ * stepDist;
  const surfaceY = sampleWalkSurface(nextX, nextZ, fromPos.y);
  if (surfaceY === null || surfaceY - fromPos.y > 0.56) {
    return { ok: false, surfaceY: null };
  }

  return { ok: true, surfaceY };
}

function updateWalker(dt) {
  if (!walkerActive) return;

  const pos = walker.root.position;
  let speed = 0;

  if (walkerManualMode) {
    // DOOM-style controls:
    // Left/Right turn in place · Up/Down (or W/S) forward/back · A/D (or Q/E) strafe · Shift run
    const turnInput = (walkerKeys.left ? 1 : 0) - (walkerKeys.right ? 1 : 0);
    const driveInput = (walkerKeys.up ? 1 : 0) - (walkerKeys.down ? 1 : 0);
    const strafeInput = (walkerKeys.strafeRight ? 1 : 0) - (walkerKeys.strafeLeft ? 1 : 0);

    if (turnInput !== 0) {
      const turnSpeed = walkerKeys.run ? 2.8 : 2.1; // radians/sec
      walkerHeading.yaw += turnInput * turnSpeed * dt;
    }

    if (driveInput !== 0 || strafeInput !== 0) {
      const fwdX = Math.sin(walkerHeading.yaw);
      const fwdZ = Math.cos(walkerHeading.yaw);
      // Right vector relative to forward (fwdX, 0, fwdZ) crossed with up (0, 1, 0)
      const rightX = -fwdZ;
      const rightZ = fwdX;

      let moveX = fwdX * driveInput + rightX * strafeInput;
      let moveZ = fwdZ * driveInput + rightZ * strafeInput;
      const len = Math.hypot(moveX, moveZ);
      if (len > 1e-6) {
        moveX /= len;
        moveZ /= len;

        const baseSpeed = driveInput < 0 && strafeInput === 0 ? 2.25 : 2.95;
        const moveSpeed = walkerKeys.run ? baseSpeed * 1.65 : baseSpeed;
        const stepDist = moveSpeed * dt;
        const moveYaw = Math.atan2(moveX, moveZ);
        const result = isStepClearOfWalls(pos, moveYaw, stepDist);
        if (result.ok) {
          pos.x += moveX * stepDist;
          pos.z += moveZ * stepDist;
          if (walkerGrounded) {
            if (pos.y - result.surfaceY > 0.45) {
              // Step off a ledge or into a hole: let gravity pull the walker straight down!
              walkerGrounded = false;
              walkerVelY = Math.max(walkerVelY, 0);
            } else {
              pos.y += (result.surfaceY - pos.y) * Math.min(1, dt * 14);
            }
          }
          markCellAreaVisited(pos.x, pos.z);
          speed = moveSpeed * (driveInput < 0 ? -1 : 1);
        } else {
          // Wall-sliding (classic DOOM feel): try moving along X or Z independently
          const resX = Math.abs(moveX) > 0.1 ? isStepClearOfWalls(pos, moveX > 0 ? Math.PI / 2 : -Math.PI / 2, stepDist * Math.abs(moveX)) : { ok: false };
          const resZ = Math.abs(moveZ) > 0.1 ? isStepClearOfWalls(pos, moveZ > 0 ? 0 : Math.PI, stepDist * Math.abs(moveZ)) : { ok: false };
          if (resX.ok) {
            pos.x += moveX * stepDist;
            if (walkerGrounded) pos.y += (resX.surfaceY - pos.y) * Math.min(1, dt * 14);
            markCellAreaVisited(pos.x, pos.z);
            speed = moveSpeed * Math.abs(moveX);
          } else if (resZ.ok) {
            pos.z += moveZ * stepDist;
            if (walkerGrounded) pos.y += (resZ.surfaceY - pos.y) * Math.min(1, dt * 14);
            markCellAreaVisited(pos.x, pos.z);
            speed = moveSpeed * Math.abs(moveZ);
          }
        }
      }
    }

    // Vertical jump, double/multi-jump, hold-to-boost & gravity physics
    const groundBelowY = sampleWalkSurface(pos.x, pos.z, pos.y) ?? 0;
    if (!walkerGrounded || pos.y > groundBelowY + 0.08) {
      walkerGrounded = false;
      if (walkerSpaceHeld) {
        // Holding Space counters gravity and boosts smoothly upward
        walkerVelY = Math.min(WALKER_MAX_RISE_SPEED, walkerVelY + (WALKER_BOOST_ACCEL - WALKER_GRAVITY) * dt);
      } else {
        walkerVelY -= WALKER_GRAVITY * dt;
      }
      pos.y += walkerVelY * dt;
      if (walkerVelY <= 0 && pos.y <= groundBelowY) {
        pos.y = groundBelowY;
        walkerVelY = 0;
        walkerAirSpeed = 2.45;
        walkerGrounded = true;
      }
    } else {
      walkerVelY = 0;
      walkerAirSpeed = 2.45;
      walkerGrounded = true;
    }

    walkerProgressPos.copy(pos);
    walkerAnchorPos.copy(pos);
    walkerStuckTimer = 0;
    walkerStuckCount = 0;
  } else if (walkerPauseTimer > 0) {
    walkerPauseTimer -= dt;
  } else {
    const dx = walkerTarget.x - pos.x;
    const dz = walkerTarget.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const arriveDist = walkerQueue.length > 0 ? 0.48 : 0.32;

    if (dist < arriveDist) {
      if (walkerQueue.length === 0) {
        // Brief scenic pause only at the end of a route, keeping exploration flowing smoothly
        walkerPauseTimer = randRange(0.35, 0.75);
      }
      advanceWalkerTarget();
    } else {
      const targetYaw = Math.atan2(dx, dz);
      let diff = targetYaw - walkerHeading.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      walkerHeading.yaw += diff * Math.min(1, dt * 7.5);

      const moveSpeed = 2.05;
      const stepDist = moveSpeed * dt;

      // Turn smoothly toward the waypoint before stepping forward so walls beside us
      // don't falsely trigger a blocked state while turning around.
      if (Math.abs(diff) > 0.7) {
        walkerBlockedTimer = 0;
      } else {
        const riseNeeded = walkerTarget.y - pos.y;
        // Gap-leap between nearby elevated structures (e.g. inverted pyramid -> inverted pyramid)
        if (walkerGrounded && pos.y >= 1.5 && walkerTarget.y >= 1.5 && dist >= 1.35 && dist <= 5.4) {
          const peekX = pos.x + Math.sin(walkerHeading.yaw) * 0.6;
          const peekZ = pos.z + Math.cos(walkerHeading.yaw) * 0.6;
          const peekY = sampleWalkSurface(peekX, peekZ, pos.y);
          if (peekY !== null && peekY < pos.y - 0.85) {
            const apexClear = Math.max(0, riseNeeded) + 0.95;
            const jumpVel = THREE.MathUtils.clamp(
              Math.sqrt(2 * WALKER_GRAVITY * apexClear),
              WALKER_JUMP_VELOCITY,
              14.5
            );
            const disc = Math.max(0, jumpVel * jumpVel - 2 * WALKER_GRAVITY * riseNeeded);
            const tFlight = Math.max(0.35, (jumpVel + Math.sqrt(disc)) / WALKER_GRAVITY);
            walkerAirSpeed = THREE.MathUtils.clamp((dist + 0.25) / tFlight, 2.4, 7.5);
            walkerVelY = jumpVel;
            walkerGrounded = false;
          }
        }
        // Initiate an autonomous jump when the next cell/ledge/inverted-pyramid top sits higher than a normal step
        if (walkerGrounded && riseNeeded > 0.58 && riseNeeded <= 5.8 && dist < 3.4) {
          const jumpVel = Math.sqrt(2 * WALKER_GRAVITY * (riseNeeded + 0.85));
          walkerVelY = THREE.MathUtils.clamp(jumpVel, WALKER_JUMP_VELOCITY, 14.5);
          walkerAirSpeed = riseNeeded > 0.25 ? 2.45 : 2.2;
          walkerGrounded = false;
        }

        if (!walkerGrounded) {
          // While airborne, arc smoothly toward the target without passing through solid walls.
          // If a wall blocks horizontally, vertical jump velocity lifts the walker up until it clears the edge.
          const airSpeed = walkerAirSpeed;
          const airStep = airSpeed * dt;
          if (isAirStepClear(pos, walkerHeading.yaw, airStep)) {
            pos.x += Math.sin(walkerHeading.yaw) * airStep;
            pos.z += Math.cos(walkerHeading.yaw) * airStep;
            markCellAreaVisited(pos.x, pos.z);
            speed = airSpeed;
          } else {
            speed = 0;
          }
          walkerBlockedTimer = 0;
        } else {
          const result = isStepClearOfWalls(pos, walkerHeading.yaw, stepDist);
          if (result.ok) {
            pos.x += Math.sin(walkerHeading.yaw) * stepDist;
            pos.z += Math.cos(walkerHeading.yaw) * stepDist;
            if (pos.y - result.surfaceY > 0.55) {
              // Stepping off a ledge: let gravity carry it smoothly downward
              walkerGrounded = false;
              walkerVelY = Math.max(walkerVelY, 0);
            } else {
              pos.y += (result.surfaceY - pos.y) * Math.min(1, dt * 14);
            }
            markCellAreaVisited(pos.x, pos.z);
            speed = moveSpeed;
            walkerBlockedTimer = 0;
          } else {
            // If blocked by a jumpable block/ledge directly ahead, leap onto it!
            const aheadY = sampleNavCell(
              pos.x + Math.sin(walkerHeading.yaw) * 1.15,
              pos.z + Math.cos(walkerHeading.yaw) * 1.15
            );
            const ledgeRise = aheadY && aheadY.walkable ? aheadY.y - pos.y : 0;
            if (ledgeRise > 0.55 && ledgeRise <= 5.5) {
              const jumpVel = Math.sqrt(2 * WALKER_GRAVITY * (ledgeRise + 0.85));
              walkerVelY = THREE.MathUtils.clamp(jumpVel, WALKER_JUMP_VELOCITY, 14.5);
              walkerGrounded = false;
              walkerBlockedTimer = 0;
            } else {
              // Wait briefly while finishing turn, then blacklist the blocked cell & replan
              walkerBlockedTimer += dt;
              if (walkerBlockedTimer > 0.35) {
                walkerBlockedTimer = 0;
                const tIdx = worldToNavIdx(walkerTarget.x, walkerTarget.z);
                if (tIdx >= 0) walkerBlockedCells.add(tIdx);
                markCellAreaVisited(walkerTarget.x, walkerTarget.z);
                walkerQueue.length = 0;
                enqueueNextWalkerRoute();
                advanceWalkerTarget();
              }
            }
          }
        }
      }
    }

    // Gravity & landing physics for autonomous jumps and drop-offs
    const groundBelowY = sampleWalkSurface(pos.x, pos.z, pos.y) ?? 0;
    if (!walkerGrounded || pos.y > groundBelowY + 0.08) {
      walkerGrounded = false;
      walkerVelY -= WALKER_GRAVITY * dt;
      pos.y += walkerVelY * dt;
      if (walkerVelY <= 0 && pos.y <= groundBelowY) {
        pos.y = groundBelowY;
        walkerVelY = 0;
        walkerAirSpeed = 2.45;
        walkerGrounded = true;
      }
    } else {
      walkerVelY = 0;
      walkerAirSpeed = 2.45;
      walkerGrounded = true;
    }

    // Progress & anti-trap watchdog: reset stuck counter only once the walker covers real ground.
    // If trapped or oscillating inside a tight pocket between objects, cleanly respawn in open space.
    if (pos.distanceTo(walkerAnchorPos) > 2.2) {
      walkerAnchorPos.copy(pos);
      walkerProgressPos.copy(pos);
      walkerStuckTimer = 0;
      walkerStuckCount = 0;
    } else if (pos.distanceTo(walkerProgressPos) > 0.45) {
      walkerProgressPos.copy(pos);
      walkerStuckTimer = 0;
    } else {
      walkerStuckTimer += dt;
      if (walkerStuckTimer > 1.8) {
        walkerStuckTimer = 0;
        walkerStuckCount++;
        if (walkerStuckCount >= 2 || (pos.y > 1.0 && walkerTarget.y < pos.y - 0.5)) {
          respawnWalkerInOpenSpace();
        } else {
          const tIdx = worldToNavIdx(walkerTarget.x, walkerTarget.z);
          if (tIdx >= 0) walkerBlockedCells.add(tIdx);
          walkerQueue.length = 0;
          const curIdx = worldToNavIdx(pos.x, pos.z);
          if (curIdx >= 0 && walkerNav) {
            const openIdx = findNearestOpenCellIdx(curIdx);
            if (openIdx >= 0) {
              const oc = walkerNav.cells[openIdx];
              pos.set(oc.x, oc.y, oc.z);
            }
          }
          walkerProgressPos.copy(pos);
          enqueueNextWalkerRoute();
          advanceWalkerTarget();
        }
      }
    }
  }

  walker.root.rotation.y = walkerHeading.yaw;
  walker.bodyPivot.visible = walkerActive && !walkerFirstPerson;
  walker.dirPointer.visible = walkerManualMode && !walkerFirstPerson;

  // Animate abstract triangular dipyramid: gentle hover bob, slow spin, and forward lean
  const moving = Math.abs(speed) > 0.1;
  walkerWalkPhase += dt * (moving ? 3.2 : 1.3);
  walker.bodyPivot.position.y = 1.12 + Math.sin(walkerWalkPhase * 1.4) * 0.12;
  walker.bodyPivot.rotation.y += dt * (moving ? 0.9 : 0.45);
  const desiredTilt = speed > 0.1 ? 0.2 : speed < -0.1 ? -0.15 : 0;
  walker.bodyPivot.rotation.x += (desiredTilt - walker.bodyPivot.rotation.x) * Math.min(1, dt * 5);

  // First-person camera directly from the walker's perspective
  if (walkerFirstPerson) {
    if (!walkerManualMode) {
      // Steady gimbal mode for auto-walker: look ahead along the upcoming path so sharp
      // grid zigzags don't whip the view, damp vertical stair/jump steps, and skip head bob.
      if (!fpvSmoothInitialized) {
        fpvSmoothYaw = walkerHeading.yaw;
        fpvSmoothY = pos.y + 1.42;
        fpvSmoothInitialized = true;
      }

      const lookAheadIdx = Math.min(walkerQueue.length - 1, 3);
      const lookPt = lookAheadIdx >= 0 ? walkerQueue[lookAheadIdx] : walkerTarget;
      const ldx = lookPt.x - pos.x;
      const ldz = lookPt.z - pos.z;
      const lookYaw = Math.hypot(ldx, ldz) > 0.8 ? Math.atan2(ldx, ldz) : walkerHeading.yaw;

      let yawDiff = lookYaw - fpvSmoothYaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      fpvSmoothYaw += yawDiff * (1 - Math.exp(-dt * 1.85));
      fpvSmoothY += (pos.y + 1.42 - fpvSmoothY) * (1 - Math.exp(-dt * 4.2));

      const cosPitch = Math.cos(walkerPitch);
      const fwdX = Math.sin(fpvSmoothYaw) * cosPitch;
      const fwdY = Math.sin(walkerPitch);
      const fwdZ = Math.cos(fpvSmoothYaw) * cosPitch;

      camera.position.set(pos.x, fpvSmoothY, pos.z);
      controls.target.set(pos.x + fwdX * 8, fpvSmoothY + fwdY * 8, pos.z + fwdZ * 8);
      camera.lookAt(controls.target);
      return;
    }

    // Crisp, responsive camera during manual DOOM-style control
    fpvSmoothYaw = walkerHeading.yaw;
    fpvSmoothY = pos.y + 1.38;
    const bob = moving ? Math.sin(walkerWalkPhase * 2.2) * 0.045 : Math.sin(walkerWalkPhase * 1.1) * 0.015;
    const eyeY = pos.y + 1.38 + bob;
    const cosPitch = Math.cos(walkerPitch);
    const fwdX = Math.sin(walkerHeading.yaw) * cosPitch;
    const fwdY = Math.sin(walkerPitch);
    const fwdZ = Math.cos(walkerHeading.yaw) * cosPitch;

    camera.position.set(pos.x, eyeY, pos.z);
    controls.target.set(pos.x + fwdX * 8, eyeY + fwdY * 8, pos.z + fwdZ * 8);
    camera.lookAt(controls.target);
    return;
  }

  // Smooth cinema-gimbal follow camera focused on the walker with calm occlusion avoidance
  if (walkerFollowCamera && !userCameraHold && userCameraHoldTimer <= 0) {
    const followDist = 6.8;
    const baseFollowHeight = 3.8;
    walkerDesiredTarget.set(pos.x, pos.y + 1.2, pos.z);

    // Gently follow the walker's general heading without whipping on sharp corner turns
    // (In manual mode, align cleanly behind the walker so straight-ahead aiming feels exact.)
    const desiredBaseYaw = walkerManualMode
      ? walkerHeading.yaw + Math.PI
      : walkerHeading.yaw + Math.PI + walkerCamAngleOffset;
    let baseYawDiff = desiredBaseYaw - walkerCamGoalYaw;
    while (baseYawDiff > Math.PI) baseYawDiff -= Math.PI * 2;
    while (baseYawDiff < -Math.PI) baseYawDiff += Math.PI * 2;
    // Only drift gradually toward heading when our current line of sight is comfortable
    const currentGoalPos = walkerCandidatePos.set(
      walkerDesiredTarget.x + Math.sin(walkerCamGoalYaw) * followDist,
      Math.max(1.8, walkerDesiredTarget.y - 1.2 + baseFollowHeight + walkerCamGoalHeight),
      walkerDesiredTarget.z + Math.cos(walkerCamGoalYaw) * followDist
    );
    const currentGoalClear = isCameraLineClear(walkerDesiredTarget, currentGoalPos);

    if (currentGoalClear) {
      walkerCamBlockedTimer = 0;
      // Calmly return height toward natural follow elevation when clear
      walkerCamGoalHeight += (0 - walkerCamGoalHeight) * Math.min(1, dt * 0.45);
      // Only let heading gently nudge the goal yaw if the candidate direction is also clear
      const nudgeYaw = walkerCamGoalYaw + baseYawDiff * Math.min(1, dt * 0.55);
      const nudgePos = walkerDesiredCamPos.set(
        walkerDesiredTarget.x + Math.sin(nudgeYaw) * followDist,
        Math.max(1.8, walkerDesiredTarget.y - 1.2 + baseFollowHeight + walkerCamGoalHeight),
        walkerDesiredTarget.z + Math.cos(nudgeYaw) * followDist
      );
      if (isCameraLineClear(walkerDesiredTarget, nudgePos)) {
        walkerCamGoalYaw = nudgeYaw;
      }
    } else {
      // Wait a tiny beat before shifting angles so brief thin pillar crossings don't whip the camera
      walkerCamBlockedTimer += dt;
      if (walkerCamBlockedTimer > 0.16) {
        const best = findUnobstructedCameraPos(
          walkerDesiredTarget,
          walkerCamGoalYaw,
          followDist,
          baseFollowHeight
        );
        if (best.angleOffsetDelta !== 0) {
          walkerCamGoalYaw += best.angleOffsetDelta;
        }
        walkerCamGoalHeight = THREE.MathUtils.clamp(
          best.pos.y - (walkerDesiredTarget.y - 1.2 + baseFollowHeight),
          0,
          4.2
        );
        walkerCamBlockedTimer = 0;
      }
    }

    // Smoothly interpolate camera yaw and height toward the stable goal (zero flip-flopping!)
    let yawDiff = walkerCamGoalYaw - walkerCamYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    walkerCamYaw += yawDiff * (1 - Math.exp(-dt * 2.0));
    walkerCamHeightOffset += (walkerCamGoalHeight - walkerCamHeightOffset) * (1 - Math.exp(-dt * 1.8));

    walkerDesiredCamPos.set(
      walkerDesiredTarget.x + Math.sin(walkerCamYaw) * followDist,
      Math.max(1.8, walkerDesiredTarget.y - 1.2 + baseFollowHeight + walkerCamHeightOffset),
      walkerDesiredTarget.z + Math.cos(walkerCamYaw) * followDist
    );

    // Steady, gentle exponential damping (no jarring speed spikes when passing obstacles)
    const posSmooth = 1 - Math.exp(-dt * 2.2);
    const targetSmooth = 1 - Math.exp(-dt * 3.4);
    camera.position.lerp(walkerDesiredCamPos, posSmooth);
    controls.target.lerp(walkerDesiredTarget, targetSmooth);
  }
}

// Add staircase / solid block buttons
ui.addTopStraight.addEventListener("click", () => {
  pushUndoSnapshot();
  addFromTopOfSelected("straight");
});
ui.addTopLeft.addEventListener("click", () => {
  pushUndoSnapshot();
  addFromTopOfSelected("left");
});
ui.addTopRight.addEventListener("click", () => {
  pushUndoSnapshot();
  addFromTopOfSelected("right");
});
ui.addGroundStair.addEventListener("click", () => {
  pushUndoSnapshot();
  addGroundStaircase();
});
ui.addSolidBlock.addEventListener("click", () => {
  pushUndoSnapshot();
  addSolidBlock();
});
ui.addPyramid.addEventListener("click", () => {
  pushUndoSnapshot();
  addPyramid();
});
ui.addTower.addEventListener("click", () => addTower(false));
ui.addRandomTower.addEventListener("click", () => addTower(true));
ui.addBlockHole.addEventListener("click", () => {
  pushUndoSnapshot();
  addHole("block-hole");
});
ui.addPyramidHole.addEventListener("click", () => {
  pushUndoSnapshot();
  addHole("pyramid-hole");
});
ui.addRandomObject.addEventListener("click", addRandomObject);
ui.newHeight.addEventListener("input", (e) => {
  state.newHeight = Number(e.target.value);
  ui.newHeightVal.textContent = state.newHeight.toFixed(1);
});

// Staircase selection & editing
ui.stairSelect.addEventListener("change", (e) => {
  setSingleSelection(e.target.value === "" ? null : Number(e.target.value));
  updateSelectionVisuals();
  refreshStairUI();
});

function updateSelected(mutator) {
  const sel = getSelectedStair();
  if (!sel) return;
  mutator(sel);
  rebuildStairMesh(sel);
  refreshStairUI();
}

// Record a single undo snapshot when beginning a slider/color adjustment
function bindUndoOnPointerDown(el) {
  el.addEventListener("pointerdown", () => pushUndoSnapshot());
}

[
  ui.stairBaseY,
  ui.blockHeight,
  ui.blockWindows,
  ui.stairX,
  ui.stairZ,
  ui.stairSteps,
  ui.stairWidth,
  ui.stairLanding,
  ui.lightColor,
  ui.lightIntensity,
  ui.lightDistance,
  ui.lightY,
  ui.lightX,
  ui.lightZ,
].forEach(bindUndoOnPointerDown);

ui.stairBaseY.addEventListener("input", (e) => {
  updateSelected((s) => (s.baseY = Number(e.target.value)));
});
ui.blockHeight.addEventListener("input", (e) => {
  updateSelected((s) => (s.height = Number(e.target.value)));
});
ui.blockWindows.addEventListener("input", (e) => {
  updateSelected((s) => (s.windowCount = Number(e.target.value)));
});
ui.blockCutout.addEventListener("change", (e) => {
  pushUndoSnapshot();
  updateSelected((s) => (s.hasCutout = e.target.checked));
});
ui.stairX.addEventListener("input", (e) => {
  const sel = getSelectedStair();
  if (!sel) return;
  const dx = Number(e.target.value) - sel.x;
  for (const item of getSelectedItems()) {
    item.x = Number((item.x + dx).toFixed(2));
    item.mesh.position.x = item.x;
  }
  refreshStairUI();
});
ui.stairZ.addEventListener("input", (e) => {
  const sel = getSelectedStair();
  if (!sel) return;
  const dz = Number(e.target.value) - sel.z;
  for (const item of getSelectedItems()) {
    item.z = Number((item.z + dz).toFixed(2));
    item.mesh.position.z = item.z;
  }
  refreshStairUI();
});
ui.rotBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    pushUndoSnapshot();
    updateSelected((s) => (s.rotDeg = Number(btn.dataset.rot)));
  });
});
ui.stairSteps.addEventListener("input", (e) => {
  updateSelected((s) => (s.steps = Number(e.target.value)));
});
ui.stairWidth.addEventListener("input", (e) => {
  updateSelected((s) => (s.width = Number(e.target.value)));
});
ui.stairLanding.addEventListener("input", (e) => {
  updateSelected((s) => (s.landing = Number(e.target.value)));
});
ui.stairSolidBase.addEventListener("change", (e) => {
  pushUndoSnapshot();
  updateSelected((s) => (s.solidBase = e.target.checked));
});
ui.deleteStair.addEventListener("click", () => {
  pushUndoSnapshot();
  deleteSelectedStair();
});

// Point light management & controls
function updateSelectedLight(mutator) {
  const sel = getSelectedLight();
  if (!sel) return;
  mutator(sel);
  applyLightProps(sel);
  refreshLightUI();
}

ui.addLight.addEventListener("click", () => {
  pushUndoSnapshot();
  addNewPointLightFromUI();
});
ui.lightSelect.addEventListener("change", (e) => {
  selectedLightId = Number(e.target.value);
  updateLightSelectionVisuals();
  refreshLightUI();
});
ui.lightColor.addEventListener("input", (e) => {
  updateSelectedLight((l) => (l.color = e.target.value));
});
ui.lightIntensity.addEventListener("input", (e) => {
  updateSelectedLight((l) => (l.intensity = Number(e.target.value)));
});
ui.lightDistance.addEventListener("input", (e) => {
  updateSelectedLight((l) => (l.distance = Number(e.target.value)));
});
ui.lightY.addEventListener("input", (e) => {
  updateSelectedLight((l) => (l.y = Number(e.target.value)));
});
ui.lightX.addEventListener("input", (e) => {
  updateSelectedLight((l) => (l.x = Number(e.target.value)));
});
ui.lightZ.addEventListener("input", (e) => {
  updateSelectedLight((l) => (l.z = Number(e.target.value)));
});
ui.lightHover.addEventListener("change", (e) => {
  pushUndoSnapshot();
  updateSelectedLight((l) => (l.hover = e.target.checked));
});
ui.lightShadows.addEventListener("change", (e) => {
  pushUndoSnapshot();
  updateSelectedLight((l) => (l.castShadows = e.target.checked));
});
ui.deleteLight.addEventListener("click", () => {
  pushUndoSnapshot();
  deleteSelectedLight();
});

// Atmosphere controls
ui.ambientIntensity.addEventListener("input", (e) => {
  state.ambientIntensity = Number(e.target.value);
  applyAtmosphereState();
});
ui.starBrightness.addEventListener("input", (e) => {
  state.starBrightness = Number(e.target.value);
  syncAtmosphereOutputs();
});
ui.fogDensity.addEventListener("input", (e) => {
  state.fogDensity = Number(e.target.value);
  applyAtmosphereState();
});
ui.showMarkings.addEventListener("change", (e) => {
  state.showMarkings = e.target.checked;
  if (state.showMarkings) {
    rebuildGroundMarkings();
  }
  applyAtmosphereState();
});
ui.showForest.addEventListener("change", (e) => {
  state.showForest = e.target.checked;
  if (state.showForest && forestGroup.children.length === 0) {
    rebuildForest();
  }
  applyAtmosphereState();
});
ui.showGrid.addEventListener("change", (e) => {
  state.showGrid = e.target.checked;
  applyAtmosphereState();
});

function saveSceneToFile() {
  const payload = {
    version: 1,
    savedAt: new Date().toISOString(),
    ...captureSnapshot(),
    atmosphere: {
      ambientIntensity: state.ambientIntensity,
      starBrightness: state.starBrightness,
      fogDensity: state.fogDensity,
      showGrid: state.showGrid,
      newHeight: state.newHeight,
      randomSceneCount: state.randomSceneCount,
    },
    camera: {
      position: camera.position.toArray(),
      target: controls.target.toArray(),
    },
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  a.href = url;
  a.download = `scene-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function loadSceneFromFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      if (!data || !Array.isArray(data.staircases) || !Array.isArray(data.pointLights)) {
        alert("That file does not look like a valid saved scene.");
        return;
      }

      pushUndoSnapshot();
      restoreSnapshot({
        nextStairId: data.nextStairId ?? data.staircases.length + 1,
        selectedStairId: data.selectedStairId ?? null,
        selectedStairIds: Array.isArray(data.selectedStairIds) ? data.selectedStairIds : [],
        staircases: data.staircases,
        nextLightId: data.nextLightId ?? data.pointLights.length + 1,
        selectedLightId: data.selectedLightId ?? null,
        pointLights: data.pointLights,
      });

      if (data.atmosphere) {
        if (typeof data.atmosphere.ambientIntensity === "number") {
          state.ambientIntensity = data.atmosphere.ambientIntensity;
        }
        if (typeof data.atmosphere.starBrightness === "number") {
          state.starBrightness = data.atmosphere.starBrightness;
        }
        if (typeof data.atmosphere.fogDensity === "number") {
          state.fogDensity = data.atmosphere.fogDensity;
        }
        if (typeof data.atmosphere.showGrid === "boolean") {
          state.showGrid = data.atmosphere.showGrid;
        }
        if (typeof data.atmosphere.newHeight === "number") {
          state.newHeight = data.atmosphere.newHeight;
        }
        if (typeof data.atmosphere.randomSceneCount === "number") {
          state.randomSceneCount = data.atmosphere.randomSceneCount;
        }
        applyAtmosphereState();
      }

      if (data.camera && Array.isArray(data.camera.position) && Array.isArray(data.camera.target)) {
        camera.position.fromArray(data.camera.position);
        controls.target.fromArray(data.camera.target);
        controls.update();
      }

      if (autoExplore) {
        refreshExploreBounds();
      }
    } catch {
      alert("Could not read that scene file. Make sure it is valid JSON.");
    } finally {
      ui.loadSceneInput.value = "";
    }
  };
  reader.readAsText(file);
}

ui.saveScene.addEventListener("click", saveSceneToFile);
ui.loadScene.addEventListener("click", () => ui.loadSceneInput.click());
ui.loadSceneInput.addEventListener("change", (e) => {
  loadSceneFromFile(e.target.files && e.target.files[0]);
});

ui.undoBtn.addEventListener("click", undoLast);

window.addEventListener("keydown", (e) => {
  const tag = e.target && e.target.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

  if (e.code === "Space") {
    e.preventDefault();
    if (!walkerActive) {
      cancelAutoCycle();
      setWalkerActive(true);
    }
    if (walkerActive) {
      cancelAutoCycle();
      walkerManualMode = true;
      walkerQueue.length = 0;
      walkerPauseTimer = 0;
      // Only trigger a fresh jump impulse on initial press (not key repeat),
      // while holding Space continuously boosts upward smoothly.
      if (!walkerSpaceHeld) {
        walkerVelY = Math.max(walkerVelY + 2.8, WALKER_JUMP_VELOCITY);
        walkerGrounded = false;
      }
      walkerSpaceHeld = true;
    }
    return;
  }

  if (e.key === "Shift") {
    walkerKeys.run = true;
    return;
  }

  const keyLower = e.key.toLowerCase();
  if (walkerFirstPerson && (keyLower === "w" || keyLower === "s" || keyLower === "a" || keyLower === "d" || keyLower === "q" || keyLower === "e")) {
    e.preventDefault();
    cancelAutoCycle();
    // Seamlessly take over manual control as soon as the user presses a movement key
    walkerManualMode = true;
    walkerQueue.length = 0;
    walkerPauseTimer = 0;
    if (keyLower === "w") walkerKeys.up = true;
    else if (keyLower === "s") walkerKeys.down = true;
    else if (keyLower === "a" || keyLower === "q") walkerKeys.strafeLeft = true;
    else if (keyLower === "d" || keyLower === "e") walkerKeys.strafeRight = true;
    return;
  }

  const arrowKeyMap = {
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
  };
  if (arrowKeyMap[e.key]) {
    e.preventDefault();
    cancelAutoCycle();
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      // Classic DOOM Alt + Left/Right strafe
      walkerKeys[e.key === "ArrowLeft" ? "strafeLeft" : "strafeRight"] = true;
    } else {
      walkerKeys[arrowKeyMap[e.key]] = true;
    }
    if (!walkerActive) {
      setWalkerActive(true);
    }
    walkerManualMode = true;
    walkerQueue.length = 0;
    walkerPauseTimer = 0;
    return;
  }

  if ((e.key === "z" || e.key === "Z") && !e.altKey) {
    e.preventDefault();
    cancelAutoCycle();
    undoLast();
  } else if (keyLower === "o") {
    e.preventDefault();
    toggleExploreMode();
  } else if (keyLower === "w") {
    e.preventDefault();
    cancelAutoCycle();
    setWalkerActive(!walkerActive);
  } else if (keyLower === "p") {
    e.preventDefault();
    setPaused(!isPaused);
  } else if (keyLower === "f") {
    e.preventDefault();
    setWalkerFirstPerson(!walkerFirstPerson);
  } else if (e.key === "Escape") {
    if (walkerFirstPerson) {
      setWalkerFirstPerson(false);
    } else if (selectedStairIds.size > 0) {
      setSingleSelection(null);
      updateSelectionVisuals();
      refreshStairUI();
    }
  }
});

window.addEventListener("keyup", (e) => {
  const keyLower = e.key.toLowerCase();
  if (e.code === "Space") walkerSpaceHeld = false;
  else if (e.key === "Shift") walkerKeys.run = false;
  else if (e.key === "ArrowUp") walkerKeys.up = false;
  else if (e.key === "ArrowDown") walkerKeys.down = false;
  else if (e.key === "ArrowLeft") {
    walkerKeys.left = false;
    walkerKeys.strafeLeft = false;
  } else if (e.key === "ArrowRight") {
    walkerKeys.right = false;
    walkerKeys.strafeRight = false;
  } else if (keyLower === "w") walkerKeys.up = false;
  else if (keyLower === "s") walkerKeys.down = false;
  else if (keyLower === "a" || keyLower === "q") walkerKeys.strafeLeft = false;
  else if (keyLower === "d" || keyLower === "e") walkerKeys.strafeRight = false;
});

ui.resetCamera.addEventListener("click", () => {
  camera.position.copy(DEFAULTS.cameraPos);
  controls.target.copy(DEFAULTS.cameraTarget);
  controls.update();
});

ui.resetScene.addEventListener("click", () => {
  pushUndoSnapshot();
  Object.assign(state, {
    ...DEFAULTS,
    cameraPos: DEFAULTS.cameraPos.clone(),
    cameraTarget: DEFAULTS.cameraTarget.clone(),
  });
  resetStaircases();
  resetLights();
  applyAtmosphereState();
});

// ---------------------------------------------------------------------------
// Viewport Click-to-Select & Drag-to-Move (Raycasting)
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const dragIntersect = new THREE.Vector3();
const dragOffset = new THREE.Vector3();

let pointerDownPos = null;
let draggingItem = null;
let didDragItem = false;

function updatePointerNDC(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

renderer.domElement.addEventListener("pointerdown", (e) => {
  if (walkerFirstPerson) {
    fpvLookDragging = true;
    fpvLastMouseX = e.clientX;
    fpvLastMouseY = e.clientY;
    renderer.domElement.style.cursor = "grabbing";
    return;
  }
  pointerDownPos = { x: e.clientX, y: e.clientY };
  didDragItem = false;
  if (e.button !== 0) return;

  updatePointerNDC(e);
  raycaster.setFromCamera(pointer, camera);

  // Light orb clicks take priority for selection (don't drag camera/blocks on orb click)
  const lightBulbs = pointLights.map((l) => l.bulb);
  const lightHits = raycaster.intersectObjects(lightBulbs, false);
  if (lightHits.length > 0 && lightHits[0].object.userData.lightId != null) {
    return;
  }

  const hits = raycaster.intersectObjects(staircasesRoot.children, true);
  if (hits.length > 0 && hits[0].object.userData.stairId != null) {
    const hit = hits[0];
    const hitId = hit.object.userData.stairId;
    // If Shift/Cmd/Ctrl is held, let pointerup toggle multi-selection instead of dragging
    if (e.shiftKey || e.metaKey || e.ctrlKey) return;
    // Only allow dragging if this object is already in the active selection
    if (!selectedStairIds.has(hitId)) return;

    const item = staircases.find((s) => s.id === hitId);
    if (!item) return;

    // Start horizontal drag along the object's base plane so pyramids, blocks,
    // and staircases all move consistently regardless of where on their face you grab.
    dragPlane.set(new THREE.Vector3(0, 1, 0), -item.baseY);
    if (raycaster.ray.intersectPlane(dragPlane, dragIntersect)) {
      dragOffset.set(item.x - dragIntersect.x, 0, item.z - dragIntersect.z);
    } else {
      dragPlane.set(new THREE.Vector3(0, 1, 0), -hit.point.y);
      dragOffset.set(item.x - hit.point.x, 0, item.z - hit.point.z);
    }
    draggingItem = item;
    pendingDragSnapshot = captureSnapshot();
    controls.enabled = false;
    renderer.domElement.style.cursor = "grabbing";
  }
});

renderer.domElement.addEventListener("pointermove", (e) => {
  if (walkerFirstPerson) {
    if (fpvLookDragging) {
      const dx = e.clientX - fpvLastMouseX;
      const dy = e.clientY - fpvLastMouseY;
      fpvLastMouseX = e.clientX;
      fpvLastMouseY = e.clientY;
      walkerHeading.yaw -= dx * 0.0055;
      walkerPitch = THREE.MathUtils.clamp(walkerPitch - dy * 0.0045, -1.05, 1.05);
    } else {
      renderer.domElement.style.cursor = "grab";
    }
    return;
  }
  updatePointerNDC(e);
  raycaster.setFromCamera(pointer, camera);

  if (draggingItem) {
    if (raycaster.ray.intersectPlane(dragPlane, dragIntersect)) {
      const rawX = dragIntersect.x + dragOffset.x;
      const rawZ = dragIntersect.z + dragOffset.z;
      const nextX = Number(THREE.MathUtils.clamp(rawX, -50, 50).toFixed(2));
      const nextZ = Number(THREE.MathUtils.clamp(rawZ, -50, 50).toFixed(2));
      const dx = nextX - draggingItem.x;
      const dz = nextZ - draggingItem.z;
      if (dx !== 0 || dz !== 0) {
        if (pendingDragSnapshot) {
          pushUndoSnapshot(pendingDragSnapshot);
          pendingDragSnapshot = null;
        }
        // Move all selected objects together by the same horizontal delta
        for (const item of getSelectedItems()) {
          item.x = Number((item.x + dx).toFixed(2));
          item.z = Number((item.z + dz).toFixed(2));
          item.mesh.position.x = item.x;
          item.mesh.position.z = item.z;
        }
        const primary = getSelectedStair() || draggingItem;
        ui.stairX.value = primary.x;
        ui.stairXVal.textContent = primary.x.toFixed(1);
        ui.stairZ.value = primary.z;
        ui.stairZVal.textContent = primary.z.toFixed(1);
        didDragItem = true;
      }
    }
    return;
  }

  // Hover cursor cue: grab on selected items, pointer on selectable items/orbs
  const lightBulbs = pointLights.map((l) => l.bulb);
  if (raycaster.intersectObjects(lightBulbs, false).length > 0) {
    renderer.domElement.style.cursor = "pointer";
    return;
  }
  const stairHits = raycaster.intersectObjects(staircasesRoot.children, true);
  if (stairHits.length > 0) {
    const hitId = stairHits[0].object.userData.stairId;
    renderer.domElement.style.cursor = selectedStairIds.has(hitId) ? "grab" : "pointer";
  } else {
    renderer.domElement.style.cursor = "default";
  }
});

function endDrag() {
  if (fpvLookDragging) {
    fpvLookDragging = false;
    renderer.domElement.style.cursor = "grab";
  }
  pendingDragSnapshot = null;
  if (draggingItem) {
    draggingItem = null;
    walkerNavDirty = true;
    if (state.showMarkings) rebuildGroundMarkings();
    controls.enabled = true;
    renderer.domElement.style.cursor = "grab";
  }
}

renderer.domElement.addEventListener("pointerup", (e) => {
  const wasDragging = draggingItem !== null;
  endDrag();

  if (!pointerDownPos) return;
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  pointerDownPos = null;
  if (dist > 5 || wasDragging || didDragItem) return;

  // On touch screens, a quick tap on empty space toggles Pause for effortless mobile viewing
  if (e.pointerType === "touch") {
    setPaused(!isPaused);
    return;
  }

  updatePointerNDC(e);
  raycaster.setFromCamera(pointer, camera);

  const lightBulbs = pointLights.map((l) => l.bulb);
  const lightHits = raycaster.intersectObjects(lightBulbs, false);
  if (lightHits.length > 0 && lightHits[0].object.userData.lightId != null) {
    selectedLightId = lightHits[0].object.userData.lightId;
    updateLightSelectionVisuals();
    refreshLightUI();
    return;
  }

  const stairHits = raycaster.intersectObjects(staircasesRoot.children, true);
  if (stairHits.length > 0 && stairHits[0].object.userData.stairId != null) {
    const hitId = stairHits[0].object.userData.stairId;
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      toggleSelection(hitId);
    } else {
      setSingleSelection(hitId);
    }
    updateSelectionVisuals();
    refreshStairUI();
    renderer.domElement.style.cursor = selectedStairIds.has(hitId) ? "grab" : "pointer";
  } else if (selectedStairIds.size > 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
    // Clicking empty space clears the active selection
    setSingleSelection(null);
    updateSelectionVisuals();
    refreshStairUI();
    renderer.domElement.style.cursor = "default";
  }
});

renderer.domElement.addEventListener("pointercancel", endDrag);
renderer.domElement.addEventListener("pointerleave", endDrag);

// ---------------------------------------------------------------------------
// Resize & Animation Loop
// ---------------------------------------------------------------------------
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();
let lastElapsed = 0;

function animate() {
  requestAnimationFrame(animate);
  const rawElapsed = clock.getElapsedTime();
  const rawDt = Math.min(0.05, rawElapsed - lastElapsed);
  lastElapsed = rawElapsed;

  if (isPaused) {
    if (!walkerFirstPerson) controls.update();
    renderer.render(scene, camera);
    return;
  }

  const dt = rawDt;
  simTime += dt;
  const t = simTime;

  if (autoCycleEnabled) {
    autoCycleTimer += dt;
    if (autoCycleTimer >= AUTO_CYCLE_SECONDS) {
      autoCycleTimer = 0;
      if (autoExplore) {
        setWalkerActive(true);
      } else {
        // Advance to the next scene type and orbit style, offsetting on wrap so
        // every pass pairs scene types with different orbit styles.
        const nextSceneIndex = (sceneTypeCycleIndex + 1) % SCENE_TYPE_ORDER.length;
        const orbitStep = nextSceneIndex === 0 ? 2 : 1;
        const nextOrbitIndex = (exploreCycleIndex + orbitStep) % EXPLORE_CYCLE_ORDER.length;

        state.randomSceneType = SCENE_TYPE_ORDER[nextSceneIndex];
        if (ui.randomSceneType) ui.randomSceneType.value = state.randomSceneType;
        generateRandomScene(false);

        sceneTypeCycleIndex = nextSceneIndex;
        exploreCycleIndex = nextOrbitIndex;
        state.exploreMode = EXPLORE_CYCLE_ORDER[exploreCycleIndex];
        if (ui.exploreMode) ui.exploreMode.value = state.exploreMode;
      }
    }
  }

  if (userCameraHoldTimer > 0 && !userCameraHold) {
    userCameraHoldTimer = Math.max(0, userCameraHoldTimer - dt);
  }

  if (autoExplore && !userCameraHold && userCameraHoldTimer <= 0) {
    exploreTime += dt;
    let radius;
    let height;
    let targetX = exploreCenter.x + Math.sin(exploreTime * 0.19) * 1.6;
    let targetY = exploreCenter.y + Math.sin(exploreTime * 0.23) * 0.6;
    let targetZ = exploreCenter.z + Math.cos(exploreTime * 0.17) * 1.6;

    if (state.exploreMode === "trees") {
      // Lower sweeping orbit weaving through the outer cone forest looking inward at the city
      exploreAngle += dt * 0.12;
      radius = exploreBaseRadius * (1.28 + Math.sin(exploreTime * 0.23) * 0.24);
      height = 2.0 + Math.sin(exploreTime * 0.29) * 0.9 + Math.cos(exploreTime * 0.17) * 0.45;
      targetY = Math.max(2.0, exploreCenter.y + 1.1 + Math.sin(exploreTime * 0.2) * 0.7);
    } else if (state.exploreMode === "street") {
      // Close low glide skimming right past staircases, yellow windows, and glowing holes
      exploreAngle += dt * 0.15;
      radius = exploreBaseRadius * (0.58 + Math.sin(exploreTime * 0.31) * 0.18);
      height = 1.65 + Math.sin(exploreTime * 0.34) * 0.75;
      targetY = Math.max(1.2, exploreCenter.y * 0.7 + Math.sin(exploreTime * 0.22) * 0.5);
    } else if (state.exploreMode === "overhead") {
      // High zenith view framing the radial forest paths, groves, shadows, and holes
      exploreAngle += dt * 0.11;
      radius = exploreBaseRadius * (0.72 + Math.sin(exploreTime * 0.18) * 0.18);
      height = exploreBaseRadius * 1.35 + Math.sin(exploreTime * 0.19) * 3.0;
      targetX = exploreCenter.x + Math.sin(exploreTime * 0.15) * 1.2;
      targetY = 0.5;
      targetZ = exploreCenter.z + Math.cos(exploreTime * 0.14) * 1.2;
    } else {
      // Classic High Orbit
      exploreAngle += dt * 0.16;
      radius = exploreBaseRadius * (0.9 + Math.sin(exploreTime * 0.27) * 0.22);
      height =
        exploreCenter.y + 4.2 + Math.sin(exploreTime * 0.21 + 0.6) * 2.8 + Math.cos(exploreTime * 0.13) * 1.1;
    }

    exploreDesiredPos.set(
      exploreCenter.x + Math.sin(exploreAngle) * radius,
      Math.max(1.2, height),
      exploreCenter.z + Math.cos(exploreAngle) * radius
    );
    exploreDesiredTarget.set(targetX, targetY, targetZ);

    const smooth = 1 - Math.exp(-dt * 2.0);
    camera.position.lerp(exploreDesiredPos, smooth);
    controls.target.lerp(exploreDesiredTarget, smooth);
  }

  updateWalker(dt);

  for (const item of pointLights) {
    const bobOffset = item.hover ? Math.sin(t * 1.15 + item.phase) * 0.28 : 0;
    item.rig.position.set(item.x, item.y + bobOffset, item.z);
    if (item.ring.visible) {
      item.ring.quaternion.copy(camera.quaternion);
    }
  }

  for (const beacon of beaconItems) {
    const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * beacon.speed + beacon.phase));
    beacon.haloMat.opacity = 0.28 + pulse * 0.62;
    const s = 0.65 + pulse * 0.55;
    beacon.halo.scale.set(s, s, 1);
  }

  for (const fh of fireHoleItems) {
    // Slow-moving scene breeze sweeping diagonally across the plaza so nearby holes
    // react in sequence. Most of the time flames rest calm; occasional breezes stir
    // them slightly or strongly.
    const breezePhase = t * 0.32 - (fh.worldX * 0.08 + fh.worldZ * 0.06);
    const gustRaw =
      Math.max(0, Math.sin(breezePhase) - 0.15) * 0.85 +
      Math.max(0, Math.sin(breezePhase * 0.47 + 1.9) - 0.35) * 1.1;
    // Per-hole independent calm/active envelope so individual holes rest or flicker differently
    const localEnvelope = Math.max(0, Math.sin(t * 0.21 + fh.phase) * 0.6 + 0.25);
    const activity = THREE.MathUtils.clamp(gustRaw * 0.65 + localEnvelope * 0.45, 0, 1);

    // Subtle slow flame motion scaled by the breeze activity (0 = steady, 1 = lively flicker)
    const f1 = Math.sin(t * fh.speed + fh.phase);
    const f2 = Math.sin(t * fh.speed * 1.73 + fh.phase * 1.4);
    const flutter = 0.65 * f1 + 0.35 * f2;
    const wave = THREE.MathUtils.clamp(fh.calmLevel + flutter * (0.04 + activity * 0.36), 0.15, 1);

    const flicker = 0.82 + wave * 0.34;
    fh.light.intensity = fh.baseIntensity * flicker;
    fh.light.color.copy(fireColorDeep).lerp(fireColorBright, wave);
    if (fh.glowMat) {
      fh.glowMat.opacity = Math.min(1, fh.baseOpacity * (0.84 + wave * 0.32));
      fh.glowMat.color.copy(fireColorDeep).lerp(fireColorBright, wave * 0.9);
    }
    fh.rimMat.opacity = 0.56 + wave * 0.24;
    fh.rimMat.color.copy(fireColorDeep).lerp(fireColorBright, wave * 0.85);
  }

  starfield.stars.rotation.y = t * 0.004;
  starfield.material.opacity = Math.min(
    1,
    (0.84 + Math.sin(t * 0.9) * 0.06) * state.starBrightness
  );
  starfield.material.size = 0.65 + state.starBrightness * 0.15;

  if (!walkerFirstPerson) controls.update();
  renderer.render(scene, camera);
}

generateRandomScene(false);
// ---------------------------------------------------------------------------
// Auto-hide HUD & Controls after 2 seconds of mouse inactivity
// ---------------------------------------------------------------------------
const HUD_IDLE_MS = 2000;
let hudIdleTimer = null;

function resetHudIdleTimer() {
  if (document.body.classList.contains("hud-hidden")) {
    document.body.classList.remove("hud-hidden");
  }
  if (hudIdleTimer) clearTimeout(hudIdleTimer);
  hudIdleTimer = setTimeout(() => {
    document.body.classList.add("hud-hidden");
  }, HUD_IDLE_MS);
}

["pointermove", "pointerdown", "wheel", "touchstart"].forEach((evt) => {
  window.addEventListener(evt, resetHudIdleTimer, { passive: true });
});
resetHudIdleTimer();

applyAtmosphereState();
animate();
