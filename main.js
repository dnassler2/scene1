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
  randomSceneCount: 12,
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

// ---------------------------------------------------------------------------
// Renderer, Scene, Camera, Controls
// ---------------------------------------------------------------------------
const canvas = document.getElementById("scene-canvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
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
  });

  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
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

function getStairTopY(stair) {
  return stair.type === "block" || stair.type === "pyramid"
    ? stair.baseY + stair.height
    : stair.baseY + stair.steps * STEP_HEIGHT;
}

function getStairTotalDepth(stair) {
  return stair.type === "block" || stair.type === "pyramid"
    ? stair.landing
    : stair.steps * STEP_DEPTH + stair.landing;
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

function buildStairGeometry(stair) {
  if (stair.type === "block") {
    const geo = new THREE.BoxGeometry(stair.width, stair.height, stair.landing);
    // Keep front-bottom-center at local (0, 0, 0), extending toward -Z
    geo.translate(0, stair.height / 2, -stair.landing / 2);
    return geo;
  }

  if (stair.type === "pyramid") {
    return createPyramidGeometry(stair.width, stair.height, stair.landing);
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

function rebuildStairMesh(stair) {
  if (stair.mesh) {
    stair.mesh.geometry.dispose();
  } else {
    stair.mesh = new THREE.Mesh(new THREE.BufferGeometry(), stairMaterialBase);
    stair.mesh.castShadow = true;
    stair.mesh.receiveShadow = true;
    stair.mesh.userData.stairId = stair.id;
    staircasesRoot.add(stair.mesh);
  }

  stair.mesh.geometry = buildStairGeometry(stair);
  stair.mesh.position.set(stair.x, stair.baseY, stair.z);
  stair.mesh.rotation.y = THREE.MathUtils.degToRad(stair.rotDeg);
  stair.mesh.name = `staircase-${stair.id}`;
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
    stair.mesh.material =
      selectedStairIds.has(stair.id) ? stairMaterialSelected : stairMaterialBase;
  }
}

function getSelectedStair() {
  return staircases.find((s) => s.id === selectedStairId) || null;
}

function addStaircase(options = {}) {
  const id = nextStairId++;
  const type = options.type || "stair";
  const defaultName =
    type === "block" ? `Block ${id}` : type === "pyramid" ? `Pyramid ${id}` : `Stair ${id}`;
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
    landing: options.landing ?? (type === "block" || type === "pyramid" ? 1.5 : DEFAULT_STAIR_LANDING),
    solidBase: options.solidBase ?? true,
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
  // Place cleanly beside the selected item (or near origin if none exists)
  const offsetX = parent ? parent.x + parent.width / 2 + 2.2 : 0;
  const offsetZ = parent ? parent.z : 1.0;
  addStaircase({
    type: "block",
    x: Number(offsetX.toFixed(2)),
    z: Number(offsetZ.toFixed(2)),
    baseY: 0,
    height: Number(state.newHeight.toFixed(2)),
    rotDeg: parent ? parent.rotDeg : 0,
    width: DEFAULT_STAIR_WIDTH,
    landing: 1.5,
  });
}

function addPyramid() {
  const parent = getSelectedStair();
  if (!parent || parent.type === "pyramid") {
    addStaircase({
      type: "pyramid",
      x: 0,
      z: 0.75,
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
  setSingleSelection(null);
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

function generateRandomScene() {
  pushUndoSnapshot();
  clearAllObjects();
  clearAllLights();

  const targetCount = Math.max(1, Math.round(state.randomSceneCount));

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
  while (staircases.length < targetCount && safety < 100) {
    safety++;
    const remaining = targetCount - staircases.length;
    const theta = randRange(0, Math.PI * 2);
    const radius = randRange(4.8, 12.5);
    const roll = Math.random();

    if (roll < 0.58) {
      const w = Number(randRange(1.0, 2.3).toFixed(1));
      const d = Number((w * randRange(0.8, 1.2)).toFixed(1));
      const h = Number(randRange(1.2, 5.0).toFixed(1));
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

      if (remaining >= 2 && Math.random() < 0.72) {
        setSingleSelection(block.id);
        addPyramid();
        const pyr = getSelectedStair();
        if (pyr) {
          pyr.height = Number((w * randRange(0.9, 1.8)).toFixed(2));
          rebuildStairMesh(pyr);
        }
      }
    } else if (roll < 0.85) {
      addStaircase({
        type: "stair",
        x: Number((Math.cos(theta) * radius).toFixed(2)),
        z: Number((Math.sin(theta) * radius).toFixed(2)),
        baseY: 0,
        rotDeg: pickRandom([0, 90, 180, 270]),
        steps: randInt(4, 10),
        width: DEFAULT_STAIR_WIDTH,
        landing: DEFAULT_STAIR_LANDING,
        solidBase: true,
      });
    } else {
      const size = Number(randRange(1.1, 2.5).toFixed(1));
      addStaircase({
        type: "pyramid",
        x: Number((Math.cos(theta) * radius).toFixed(2)),
        z: Number((Math.sin(theta) * radius).toFixed(2)),
        baseY: 0,
        height: Number((size * randRange(0.9, 1.65)).toFixed(2)),
        rotDeg: pickRandom([0, 90, 180, 270]),
        width: size,
        landing: size,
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
  const camAngle = randRange(0.55, 0.95);
  camera.position.set(
    Math.sin(camAngle) * 18,
    randRange(8.5, 11.5),
    Math.cos(camAngle) * 18
  );
  controls.target.set(0, heroHeight * 0.45, 0);
  controls.update();
  if (autoExplore) {
    refreshExploreBounds();
    exploreAngle = camAngle;
  }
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

// Assemble scene
buildFloor();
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
  randomCount: document.getElementById("random-count"),
  randomCountVal: document.getElementById("random-count-val"),
  autoExplore: document.getElementById("auto-explore"),
  addTopStraight: document.getElementById("add-top-straight"),
  addTopLeft: document.getElementById("add-top-left"),
  addTopRight: document.getElementById("add-top-right"),
  addSolidBlock: document.getElementById("add-solid-block"),
  addPyramid: document.getElementById("add-pyramid"),
  addTower: document.getElementById("add-tower"),
  addRandomTower: document.getElementById("add-random-tower"),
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

function pushUndoSnapshot(snapshot = captureSnapshot()) {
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
  const canAttachStair = !!sel && sel.type !== "pyramid";
  ui.selectedControls.classList.toggle("hidden", !sel);
  ui.stairSelect.disabled = staircases.length === 0;
  ui.addTopStraight.disabled = !canAttachStair;
  ui.addTopLeft.disabled = !canAttachStair;
  ui.addTopRight.disabled = !canAttachStair;

  if (!sel) return;

  const isBlock = sel.type === "block";
  const isPyramid = sel.type === "pyramid";
  const isShape = isBlock || isPyramid;

  ui.baseYRow.classList.toggle("hidden", isBlock);
  ui.blockHeightRow.classList.toggle("hidden", !isShape);
  ui.stepsRow.classList.toggle("hidden", isShape);
  ui.solidBaseRow.classList.toggle("hidden", isShape);
  ui.heightLabel.firstChild.textContent = isPyramid ? "Pyramid height " : "Block height ";
  ui.depthLabel.firstChild.textContent = isShape ? "Depth " : "Landing depth ";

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
  ui.showGrid.checked = state.showGrid;
}

function applyAtmosphereState() {
  hemiLight.intensity = state.ambientIntensity;
  scene.fog.density = state.fogDensity;
  gridHelper.visible = state.showGrid;
  syncAtmosphereOutputs();
}

// Panel collapse
ui.togglePanel.addEventListener("click", () => {
  const collapsed = ui.panel.classList.toggle("collapsed");
  ui.togglePanel.innerHTML = collapsed ? "+" : "&minus;";
});

ui.randomScene.addEventListener("click", generateRandomScene);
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
  ui.autoExplore.textContent = enabled ? "Stop Explore" : "Auto Explore";
  if (enabled) {
    refreshExploreBounds();
    // Seed angle from current camera position so motion starts smoothly with no jump
    const dx = camera.position.x - exploreCenter.x;
    const dz = camera.position.z - exploreCenter.z;
    exploreAngle = Math.atan2(dx, dz);
    exploreTime = 0;
  }
}

ui.autoExplore.addEventListener("click", () => setAutoExplore(!autoExplore));
controls.addEventListener("start", () => {
  if (autoExplore) setAutoExplore(false);
});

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

  if ((e.key === "z" || e.key === "Z") && !e.altKey) {
    e.preventDefault();
    undoLast();
  } else if (e.code === "Space") {
    e.preventDefault();
    setAutoExplore(!autoExplore);
  } else if (e.key === "Escape" && selectedStairIds.size > 0) {
    setSingleSelection(null);
    updateSelectionVisuals();
    refreshStairUI();
  }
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

  const hits = raycaster.intersectObjects(staircasesRoot.children, false);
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
  const stairHits = raycaster.intersectObjects(staircasesRoot.children, false);
  if (stairHits.length > 0) {
    const hitId = stairHits[0].object.userData.stairId;
    renderer.domElement.style.cursor = selectedStairIds.has(hitId) ? "grab" : "pointer";
  } else {
    renderer.domElement.style.cursor = "default";
  }
});

function endDrag() {
  pendingDragSnapshot = null;
  if (draggingItem) {
    draggingItem = null;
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

  const stairHits = raycaster.intersectObjects(staircasesRoot.children, false);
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
  const t = clock.getElapsedTime();
  const dt = Math.min(0.05, t - lastElapsed);
  lastElapsed = t;

  if (autoExplore) {
    exploreTime += dt;
    exploreAngle += dt * 0.16;

    // Gentle undulating radius, height, and look target for a cinematic drift
    const radius = exploreBaseRadius * (0.9 + Math.sin(exploreTime * 0.27) * 0.22);
    const height =
      exploreCenter.y + 4.2 + Math.sin(exploreTime * 0.21 + 0.6) * 2.8 + Math.cos(exploreTime * 0.13) * 1.1;

    exploreDesiredPos.set(
      exploreCenter.x + Math.sin(exploreAngle) * radius,
      Math.max(1.8, height),
      exploreCenter.z + Math.cos(exploreAngle) * radius
    );
    exploreDesiredTarget.set(
      exploreCenter.x + Math.sin(exploreTime * 0.19) * 1.6,
      exploreCenter.y + Math.sin(exploreTime * 0.23) * 0.6,
      exploreCenter.z + Math.cos(exploreTime * 0.17) * 1.6
    );

    const smooth = 1 - Math.exp(-dt * 2.2);
    camera.position.lerp(exploreDesiredPos, smooth);
    controls.target.lerp(exploreDesiredTarget, smooth);
  }

  for (const item of pointLights) {
    const bobOffset = item.hover ? Math.sin(t * 1.15 + item.phase) * 0.28 : 0;
    item.rig.position.set(item.x, item.y + bobOffset, item.z);
    if (item.ring.visible) {
      item.ring.quaternion.copy(camera.quaternion);
    }
  }

  starfield.stars.rotation.y = t * 0.004;
  starfield.material.opacity = Math.min(
    1,
    (0.84 + Math.sin(t * 0.9) * 0.06) * state.starBrightness
  );
  starfield.material.size = 0.65 + state.starBrightness * 0.15;

  controls.update();
  renderer.render(scene, camera);
}

resetStaircases();
resetLights();
applyAtmosphereState();
animate();
