"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { Camera, ImagePlus, RotateCcw, Sun, X } from "lucide-react";
import {
  CAMERA_AZIMUTH_PRESETS,
  CAMERA_ELEVATION_PRESETS,
  CAMERA_FOCAL_OPTIONS,
  CAMERA_FRAMING_OPTIONS,
  DEFAULT_CAMERA_OPTICAL_PARAMS,
  DEFAULT_LIGHTING_OPTICAL_PARAMS,
  LIGHT_QUALITY_OPTIONS,
  SPECIAL_LIGHT_EFFECT_PRESETS,
  compileOpticalPrompt,
  kelvinToRgb,
  lightAnglesToStageCoords,
  lightStageCoordsToAngles,
  type CameraOpticalParams,
  type CompiledOpticalPrompt,
  type FocalLengthOption,
  type FramingOption,
  type LightQualityOption,
  type LightingOpticalParams,
  type SpecialLightEffect,
} from "@/lib/engines";
import { fileToDataUrl } from "@/lib/idb";
import {
  DccButton,
  DccCheckbox,
  SegmentedControl,
} from "@/components/ui/dcc-primitives";

export interface OpticalMountPayload {
  cameraEnabled: boolean;
  lightingEnabled: boolean;
  camera: CameraOpticalParams;
  lighting: LightingOpticalParams;
  compiled: CompiledOpticalPrompt;
}

export interface OpticalCameraPopoverProps {
  open: boolean;
  onClose: () => void;
  initialTab?: "camera" | "lighting";
  initialCamera?: CameraOpticalParams;
  initialLighting?: LightingOpticalParams;
  initialCameraEnabled?: boolean;
  initialLightingEnabled?: boolean;
  previewImageUrl?: string | null;
  onConfirm: (payload: OpticalMountPayload) => void;
}

type OpticalTab = "camera" | "lighting";

const KELVIN_PRESETS: readonly { k: number; label: string }[] = [
  { k: 2900, label: "2900K 暖烛" },
  { k: 3400, label: "3400K 暖金" },
  { k: 4400, label: "4400K 暖白" },
  { k: 5200, label: "5200K 日光" },
  { k: 6400, label: "6400K 清冷" },
  { k: 7800, label: "7800K 冷蓝" },
];

const STAGE_ORBIT_RADII: Record<FramingOption, number> = {
  closeup: 0.6,
  half: 0.76,
  medium: 0.92,
  full: 1.08,
};

const LIGHT_CANVAS_W = 236;
const LIGHT_CANVAS_H = 240;
const LIGHT_STAGE_R = Math.min(LIGHT_CANVAS_W, LIGHT_CANVAS_H) * 0.41;

function createDarkroomSubjectTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 680;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 680);
    grad.addColorStop(0, "#26262C");
    grad.addColorStop(0.6, "#1B1B20");
    grad.addColorStop(1, "#121216");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 680);

    // Rule-of-thirds hairlines
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo((512 * i) / 3, 0);
      ctx.lineTo((512 * i) / 3, 680);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, (680 * i) / 3);
      ctx.lineTo(512, (680 * i) / 3);
      ctx.stroke();
    }

    // Crisp front portrait silhouette on standee card
    ctx.fillStyle = "rgba(228,228,236,0.22)";
    ctx.beginPath();
    ctx.arc(256, 210, 70, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(256, 470, 144, 184, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    // Subtle tungsten crosshair on face center
    ctx.strokeStyle = "rgba(200,147,82,0.75)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(256, 184);
    ctx.lineTo(256, 236);
    ctx.moveTo(230, 210);
    ctx.lineTo(282, 210);
    ctx.stroke();

    ctx.fillStyle = "rgba(216,216,224,0.8)";
    ctx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("SUBJECT FRONT 0°", 256, 626);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildFrustumPositions(halfW: number, halfH: number, len: number): Float32Array {
  const z0 = -0.048;
  const z1 = -len;
  const c0 = [0, 0, z0];
  const tl = [-halfW, halfH, z1];
  const tr = [halfW, halfH, z1];
  const br = [halfW, -halfH, z1];
  const bl = [-halfW, -halfH, z1];

  return new Float32Array([
    // 4 pyramid edges from lens to frame corners
    ...c0, ...tl,
    ...c0, ...tr,
    ...c0, ...br,
    ...c0, ...bl,
    // Far viewfinder rectangle
    ...tl, ...tr,
    ...tr, ...br,
    ...br, ...bl,
    ...bl, ...tl,
    // Top orientation notch (up indicator)
    -halfW * 0.28, halfH, z1, 0, halfH + 0.028, z1,
    0, halfH + 0.028, z1, halfW * 0.28, halfH, z1,
  ]);
}

export function OpticalCameraPopover({
  open,
  onClose,
  initialTab = "camera",
  initialCamera = DEFAULT_CAMERA_OPTICAL_PARAMS,
  initialLighting = DEFAULT_LIGHTING_OPTICAL_PARAMS,
  initialCameraEnabled = true,
  initialLightingEnabled = true,
  previewImageUrl = null,
  onConfirm,
}: OpticalCameraPopoverProps): React.JSX.Element | null {
  const [activeTab, setActiveTab] = useState<OpticalTab>(initialTab);
  const [cameraParams, setCameraParams] = useState<CameraOpticalParams>(() => {
    const rawAz = initialCamera?.azimuth;
    const safeAz =
      typeof rawAz === "number" &&
      Number.isFinite(rawAz) &&
      Math.abs(rawAz) <= 95
        ? rawAz
        : -25;
    return {
      ...DEFAULT_CAMERA_OPTICAL_PARAMS,
      ...initialCamera,
      azimuth: safeAz,
    };
  });
  const [lightingParams, setLightingParams] =
    useState<LightingOpticalParams>(initialLighting);
  const [cameraEnabled, setCameraEnabled] = useState<boolean>(
    initialCameraEnabled
  );
  const [lightingEnabled, setLightingEnabled] = useState<boolean>(
    initialLightingEnabled
  );
  const [activeLightNode, setActiveLightNode] = useState<"main" | "fill">(
    "main"
  );
  const [customPreviewUrl, setCustomPreviewUrl] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [stageImageEl, setStageImageEl] = useState<HTMLImageElement | null>(
    null
  );

  const effectivePreviewUrl = customPreviewUrl ?? previewImageUrl ?? null;

  const panelRef = useRef<HTMLDivElement | null>(null);
  const threeMountRef = useRef<HTMLDivElement | null>(null);
  const lightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const kelvinBarRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draggingLightRef = useRef<"main" | "fill" | null>(null);
  const draggingKelvinRef = useRef<boolean>(false);

  // Sync fresh state into Three.js render loop without recreating WebGL context
  const liveSceneStateRef = useRef({
    camera: cameraParams,
    lighting: lightingParams,
  });

  useEffect(() => {
    liveSceneStateRef.current = {
      camera: cameraParams,
      lighting: lightingParams,
    };
  }, [cameraParams, lightingParams]);

  const threeTextureHandlesRef = useRef<{
    subjectMat: THREE.MeshStandardMaterial;
    subjectGroup: THREE.Group;
    defaultTex: THREE.Texture;
    uploadedTex: THREE.Texture | null;
  } | null>(null);

  // Escape key dismissal (outside dismissal is handled strictly via backdrop onPointerDown)
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, onClose]);

  // Load HTMLImageElement for 2D lighting stage preview
  useEffect(() => {
    if (!open || !effectivePreviewUrl) return;
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (active) setStageImageEl(img);
    };
    img.onerror = () => {
      if (active) setStageImageEl(null);
    };
    img.src = effectivePreviewUrl;
    return () => {
      active = false;
    };
  }, [open, effectivePreviewUrl]);

  // Mount Three.js 3D Director Stage ONLY when open === true and activeTab === "camera"
  useEffect(() => {
    if (!open || activeTab !== "camera") return;
    const container = threeMountRef.current;
    if (!container) return;

    const disposables: Array<{ dispose: () => void }> = [];
    let renderer: THREE.WebGLRenderer | null = null;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
    } catch {
      Promise.resolve().then(() => {
        setWebglError(
          "当前环境不支持 WebGL 3D 预览，仍可直接点选机位预设编译光学提示词。"
        );
      });
      return;
    }

    const width = Math.max(236, container.clientWidth);
    const height = Math.max(200, container.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0E0E11");
    scene.fog = new THREE.Fog("#0E0E11", 5.5, 13);

    // Third-person Studio Director overview camera (never collides with portrait chin/face)
    const observerCamera = new THREE.PerspectiveCamera(
      40,
      width / height,
      0.1,
      50
    );
    observerCamera.position.set(2.1, 1.65, 3.0);
    observerCamera.lookAt(0, 0.72, 0);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // 1. Studio Floor & Calibrated Turntable Rings (#2A2A2E)
    const floorGeo = new THREE.CircleGeometry(2.6, 64);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x121216,
      roughness: 0.9,
      metalness: 0.06,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.002;
    floor.receiveShadow = true;
    scene.add(floor);
    disposables.push(floorGeo, floorMat);

    const gridHelper = new THREE.GridHelper(3.2, 12, 0x2a2a2e, 0x1a1a1f);
    gridHelper.position.y = 0;
    scene.add(gridHelper);
    disposables.push(gridHelper.geometry);
    if (Array.isArray(gridHelper.material)) {
      for (const m of gridHelper.material) disposables.push(m);
    } else {
      disposables.push(gridHelper.material);
    }

    const outerRingGeo = new THREE.RingGeometry(1.065, 1.09, 72);
    const innerRingGeo = new THREE.RingGeometry(0.595, 0.612, 64);
    const scaleRingMat = new THREE.MeshBasicMaterial({
      color: 0x2a2a2e,
      side: THREE.DoubleSide,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, scaleRingMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.002;
    const innerRing = new THREE.Mesh(innerRingGeo, scaleRingMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.002;
    scene.add(outerRing);
    scene.add(innerRing);
    disposables.push(outerRingGeo, innerRingGeo, scaleRingMat);

    // Degree tick marks around turntable + front 0° tungsten marker
    const tickPoints: number[] = [];
    for (let deg = 0; deg < 360; deg += 15) {
      const rad = THREE.MathUtils.degToRad(deg);
      const rIn = deg % 45 === 0 ? 0.99 : 1.035;
      const rOut = 1.09;
      tickPoints.push(
        Math.sin(rad) * rIn,
        0.003,
        Math.cos(rad) * rIn,
        Math.sin(rad) * rOut,
        0.003,
        Math.cos(rad) * rOut
      );
    }
    const tickGeo = new THREE.BufferGeometry();
    tickGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(tickPoints, 3)
    );
    const tickMat = new THREE.LineBasicMaterial({ color: 0x34343c });
    scene.add(new THREE.LineSegments(tickGeo, tickMat));
    disposables.push(tickGeo, tickMat);

    const frontAxisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.005, 0.14),
      new THREE.Vector3(0, 0.005, 1.13),
    ]);
    const frontAxisMat = new THREE.LineBasicMaterial({
      color: 0xc89352,
      transparent: true,
      opacity: 0.52,
    });
    scene.add(new THREE.Line(frontAxisGeo, frontAxisMat));
    disposables.push(frontAxisGeo, frontAxisMat);

    // Dynamic active orbit track circle on floor
    const activeOrbitSegments = 72;
    const activeOrbitUnitPts: THREE.Vector3[] = [];
    for (let i = 0; i < activeOrbitSegments; i++) {
      const a = (i / activeOrbitSegments) * Math.PI * 2;
      activeOrbitUnitPts.push(new THREE.Vector3(Math.sin(a), 0, Math.cos(a)));
    }
    const activeOrbitGeo = new THREE.BufferGeometry().setFromPoints(
      activeOrbitUnitPts
    );
    const activeOrbitMat = new THREE.LineBasicMaterial({
      color: 0xc89352,
      transparent: true,
      opacity: 0.36,
    });
    const activeOrbitLoop = new THREE.LineLoop(activeOrbitGeo, activeOrbitMat);
    activeOrbitLoop.position.y = 0.005;
    scene.add(activeOrbitLoop);
    disposables.push(activeOrbitGeo, activeOrbitMat);

    // 2. Central Customer Portrait Standee + Dark Metallic Plinth Base
    const plinthGeo = new THREE.BoxGeometry(0.84, 0.036, 0.2);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x1b1b20,
      roughness: 0.55,
      metalness: 0.3,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, 0.018, 0);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    scene.add(plinth);

    const plinthEdgesGeo = new THREE.EdgesGeometry(plinthGeo);
    const plinthEdgesMat = new THREE.LineBasicMaterial({ color: 0x2e2e36 });
    plinth.add(new THREE.LineSegments(plinthEdgesGeo, plinthEdgesMat));
    disposables.push(plinthGeo, plinthMat, plinthEdgesGeo, plinthEdgesMat);

    const subjectGroup = new THREE.Group();
    subjectGroup.position.set(0, 0.56, 0);
    scene.add(subjectGroup);

    const defaultTex = createDarkroomSubjectTexture();
    const subjectGeo = new THREE.PlaneGeometry(0.76, 1.02);
    const subjectMat = new THREE.MeshStandardMaterial({
      map: defaultTex,
      roughness: 0.48,
      metalness: 0.04,
      side: THREE.FrontSide,
    });
    const subjectFront = new THREE.Mesh(subjectGeo, subjectMat);
    subjectFront.castShadow = true;
    subjectFront.receiveShadow = true;
    subjectGroup.add(subjectFront);

    // Clean matte rear plate so viewing from behind shows a solid studio standee back
    const backPlateMat = new THREE.MeshStandardMaterial({
      color: 0x18181d,
      roughness: 0.78,
      metalness: 0.15,
      side: THREE.FrontSide,
    });
    const subjectBack = new THREE.Mesh(subjectGeo, backPlateMat);
    subjectBack.rotation.y = Math.PI;
    subjectBack.position.z = -0.006;
    subjectGroup.add(subjectBack);

    const frameEdgesGeo = new THREE.EdgesGeometry(subjectGeo);
    const frameEdgesMat = new THREE.LineBasicMaterial({
      color: 0x3a3a44,
    });
    subjectGroup.add(new THREE.LineSegments(frameEdgesGeo, frameEdgesMat));
    disposables.push(
      defaultTex,
      subjectGeo,
      subjectMat,
      backPlateMat,
      frameEdgesGeo,
      frameEdgesMat
    );

    threeTextureHandlesRef.current = {
      subjectMat,
      subjectGroup,
      defaultTex,
      uploadedTex: null,
    };

    // 3. Orbiting Miniature Cinema Camera + Tungsten Wireframe Frustum + Aiming Axis
    const cameraRigGroup = new THREE.Group();
    scene.add(cameraRigGroup);

    const rigBodyMat = new THREE.MeshStandardMaterial({
      color: 0x222228,
      roughness: 0.35,
      metalness: 0.45,
    });
    const rigTungstenEdgeMat = new THREE.LineBasicMaterial({
      color: 0xc89352,
      transparent: true,
      opacity: 0.92,
    });

    // Cinema camera body (local -Z points toward subject)
    const camBodyGeo = new THREE.BoxGeometry(0.11, 0.082, 0.145);
    const camBodyMesh = new THREE.Mesh(camBodyGeo, rigBodyMat);
    camBodyMesh.position.set(0, 0, 0.082);
    const camBodyEdges = new THREE.EdgesGeometry(camBodyGeo);
    camBodyMesh.add(new THREE.LineSegments(camBodyEdges, rigTungstenEdgeMat));
    cameraRigGroup.add(camBodyMesh);

    // Dual film magazine reels on top of camera body
    const reelGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.024, 18);
    const reelEdges = new THREE.EdgesGeometry(reelGeo);
    const reelFront = new THREE.Mesh(reelGeo, rigBodyMat);
    reelFront.rotation.z = Math.PI / 2;
    reelFront.position.set(0, 0.062, 0.05);
    reelFront.add(new THREE.LineSegments(reelEdges, rigTungstenEdgeMat));
    const reelRear = new THREE.Mesh(reelGeo, rigBodyMat);
    reelRear.rotation.z = Math.PI / 2;
    reelRear.position.set(0, 0.062, 0.118);
    reelRear.add(new THREE.LineSegments(reelEdges, rigTungstenEdgeMat));
    cameraRigGroup.add(reelFront, reelRear);

    // Optical lens barrel + matte box hood
    const lensGeo = new THREE.CylinderGeometry(0.028, 0.032, 0.045, 18);
    const lensMesh = new THREE.Mesh(lensGeo, rigBodyMat);
    lensMesh.rotation.x = Math.PI / 2;
    lensMesh.position.set(0, 0, -0.01);
    const matteBoxGeo = new THREE.BoxGeometry(0.082, 0.062, 0.02);
    const matteBoxMesh = new THREE.Mesh(matteBoxGeo, rigBodyMat);
    matteBoxMesh.position.set(0, 0, -0.04);
    const matteBoxEdges = new THREE.EdgesGeometry(matteBoxGeo);
    matteBoxMesh.add(new THREE.LineSegments(matteBoxEdges, rigTungstenEdgeMat));
    cameraRigGroup.add(lensMesh, matteBoxMesh);

    // Tungsten wireframe optical frustum pyramid
    const frustumGeo = new THREE.BufferGeometry();
    frustumGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(buildFrustumPositions(0.11, 0.145, 0.34), 3)
    );
    const frustumMat = new THREE.LineBasicMaterial({
      color: 0xc89352,
      transparent: true,
      opacity: 0.86,
    });
    const frustumWire = new THREE.LineSegments(frustumGeo, frustumMat);
    cameraRigGroup.add(frustumWire);

    disposables.push(
      rigBodyMat,
      rigTungstenEdgeMat,
      camBodyGeo,
      camBodyEdges,
      reelGeo,
      reelEdges,
      lensGeo,
      matteBoxGeo,
      matteBoxEdges,
      frustumGeo,
      frustumMat
    );

    // Tungsten aiming axis line (rig -> subjectFocus) + floor plumb line + anchor dots
    const aimAxisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.68, 0.76),
      new THREE.Vector3(0, 0.68, 0),
    ]);
    const aimAxisMat = new THREE.LineBasicMaterial({
      color: 0xc89352,
      transparent: true,
      opacity: 0.72,
    });
    const aimAxisLine = new THREE.Line(aimAxisGeo, aimAxisMat);
    scene.add(aimAxisLine);

    const plumbGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.68, 0.76),
      new THREE.Vector3(0, 0.005, 0.76),
    ]);
    const plumbMat = new THREE.LineBasicMaterial({
      color: 0xc89352,
      transparent: true,
      opacity: 0.3,
    });
    const plumbLine = new THREE.Line(plumbGeo, plumbMat);
    scene.add(plumbLine);

    const dotGeo = new THREE.SphereGeometry(0.02, 12, 12);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xc89352 });
    const focusDot = new THREE.Mesh(dotGeo, dotMat);
    focusDot.position.set(0, 0.68, 0);
    const floorFootDot = new THREE.Mesh(dotGeo, dotMat);
    scene.add(focusDot, floorFootDot);

    disposables.push(aimAxisGeo, aimAxisMat, plumbGeo, plumbMat, dotGeo, dotMat);

    // 4. Studio Lighting Rig illuminating the portrait standee
    const ambientLight = new THREE.AmbientLight(0xe4e4ec, 0.62);
    scene.add(ambientLight);

    const keyLight = new THREE.SpotLight(
      0xfff4e6,
      18,
      14,
      Math.PI / 3.4,
      0.6,
      1.15
    );
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 512;
    keyLight.shadow.mapSize.height = 512;
    keyLight.target.position.set(0, 0.62, 0);
    scene.add(keyLight);
    scene.add(keyLight.target);

    const fillLight = new THREE.PointLight(0xdbeafe, 2.6, 10, 1.3);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfde68a, 0.35);
    rimLight.position.set(0, 2.2, -2.6);
    scene.add(rimLight);

    const activeRenderer = renderer;
    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(236, container.clientWidth);
      const h = Math.max(200, container.clientHeight);
      observerCamera.aspect = w / h;
      observerCamera.updateProjectionMatrix();
      activeRenderer.setSize(w, h);
    });
    ro.observe(container);

    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const domEl = activeRenderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      e.stopPropagation();
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      domEl.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;

      setCameraParams((prev) => {
        let nextAz = prev.azimuth + dx * 0.72;
        if (nextAz > 180) nextAz -= 360;
        if (nextAz < -180) nextAz += 360;
        const nextEl = Math.max(-45, Math.min(80, prev.elevation - dy * 0.52));
        return {
          ...prev,
          azimuth: Math.round(nextAz),
          elevation: Math.round(nextEl),
        };
      });
      setCameraEnabled(true);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (domEl.hasPointerCapture(e.pointerId)) {
        domEl.releasePointerCapture(e.pointerId);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const order: FramingOption[] = ["closeup", "half", "medium", "full"];
      setCameraParams((prev) => {
        const idx = order.indexOf(prev.framing);
        if (e.deltaY > 0 && idx < order.length - 1) {
          return { ...prev, framing: order[idx + 1] };
        }
        if (e.deltaY < 0 && idx > 0) {
          return { ...prev, framing: order[idx - 1] };
        }
        return prev;
      });
      setCameraEnabled(true);
    };

    domEl.addEventListener("pointerdown", onPointerDown);
    domEl.addEventListener("pointermove", onPointerMove);
    domEl.addEventListener("pointerup", onPointerUp);
    domEl.addEventListener("pointercancel", onPointerUp);
    domEl.addEventListener("wheel", onWheel, { passive: false });

    const subjectFocus = new THREE.Vector3(0, 0.68, 0);
    const worldUp = new THREE.Vector3(0, 1, 0);
    const desiredRigPos = new THREE.Vector3(0, 0.78, 0.76);
    const currentRigPos = new THREE.Vector3(0, 0.78, 0.76);
    const rigLookMatrix = new THREE.Matrix4();
    let currentOrbitR = 0.76;
    let lastFrustumMm = -1;
    let animId = 0;

    const renderLoop = () => {
      const { camera: camState, lighting: lightState } =
        liveSceneStateRef.current;

      const focalMeta =
        CAMERA_FOCAL_OPTIONS.find((f) => f.mm === camState.focalMm) ??
        CAMERA_FOCAL_OPTIONS[2];

      if (lastFrustumMm !== focalMeta.mm) {
        lastFrustumMm = focalMeta.mm;
        const fovRad = THREE.MathUtils.degToRad(focalMeta.fov);
        const fLen = 0.34;
        const halfH = Math.max(0.065, Math.min(0.2, Math.tan(fovRad * 0.5) * fLen * 0.92));
        const halfW = halfH * 0.76;
        frustumGeo.setAttribute(
          "position",
          new THREE.BufferAttribute(buildFrustumPositions(halfW, halfH, fLen), 3)
        );
        frustumGeo.attributes.position.needsUpdate = true;
      }

      const targetOrbitR = STAGE_ORBIT_RADII[camState.framing] ?? 0.76;
      currentOrbitR = THREE.MathUtils.lerp(currentOrbitR, targetOrbitR, 0.24);
      activeOrbitLoop.scale.set(currentOrbitR, 1, currentOrbitR);

      const azRad = THREE.MathUtils.degToRad(camState.azimuth);
      const elRad = THREE.MathUtils.degToRad(camState.elevation);

      desiredRigPos.set(
        currentOrbitR * Math.cos(elRad) * Math.sin(azRad),
        Math.max(0.11, subjectFocus.y + currentOrbitR * Math.sin(elRad)),
        currentOrbitR * Math.cos(elRad) * Math.cos(azRad)
      );
      currentRigPos.lerp(desiredRigPos, 0.28);

      cameraRigGroup.position.copy(currentRigPos);
      rigLookMatrix.lookAt(currentRigPos, subjectFocus, worldUp);
      cameraRigGroup.quaternion.setFromRotationMatrix(rigLookMatrix);

      aimAxisGeo.setFromPoints([currentRigPos, subjectFocus]);
      plumbGeo.setFromPoints([
        currentRigPos,
        new THREE.Vector3(currentRigPos.x, 0.005, currentRigPos.z),
      ]);
      floorFootDot.position.set(currentRigPos.x, 0.008, currentRigPos.z);

      // Sync 3D key & fill lights from lightingParams
      const lAz = THREE.MathUtils.degToRad(lightState.mainAzimuth);
      const lEl = THREE.MathUtils.degToRad(lightState.mainElevation);
      const lightR = 2.6;
      keyLight.position.set(
        lightR * Math.cos(lEl) * Math.sin(lAz),
        Math.max(0.25, 0.75 + lightR * Math.sin(lEl)),
        lightR * Math.cos(lEl) * Math.cos(lAz)
      );

      const keyRgb = kelvinToRgb(lightState.colorTempK);
      keyLight.color.setRGB(keyRgb.r / 255, keyRgb.g / 255, keyRgb.b / 255);

      if (lightState.quality === "soft") {
        keyLight.penumbra = 0.85;
        keyLight.intensity = 17;
        rimLight.intensity = 0.35;
        ambientLight.intensity = 0.68;
      } else if (lightState.quality === "hard") {
        keyLight.penumbra = 0.1;
        keyLight.intensity = 25;
        rimLight.intensity = 0.22;
        ambientLight.intensity = 0.42;
      } else {
        keyLight.penumbra = 0.45;
        keyLight.intensity = 14;
        rimLight.intensity = 2.4;
        ambientLight.intensity = 0.45;
      }

      if (lightState.fillEnabled) {
        const fAz = THREE.MathUtils.degToRad(lightState.fillAzimuth ?? 45);
        const fEl = THREE.MathUtils.degToRad(lightState.fillElevation ?? 0);
        const fr = 2.2;
        fillLight.position.set(
          fr * Math.cos(fEl) * Math.sin(fAz),
          Math.max(0.2, 0.75 + fr * Math.sin(fEl)),
          fr * Math.cos(fEl) * Math.cos(fAz)
        );
        const fillRgb = kelvinToRgb(lightState.fillColorTempK ?? 5600);
        fillLight.color.setRGB(
          fillRgb.r / 255,
          fillRgb.g / 255,
          fillRgb.b / 255
        );
        fillLight.intensity = 3.6;
      } else {
        fillLight.intensity = 0;
      }

      activeRenderer.render(scene, observerCamera);
      animId = requestAnimationFrame(renderLoop);
    };

    animId = requestAnimationFrame(renderLoop);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      domEl.removeEventListener("pointerdown", onPointerDown);
      domEl.removeEventListener("pointermove", onPointerMove);
      domEl.removeEventListener("pointerup", onPointerUp);
      domEl.removeEventListener("pointercancel", onPointerUp);
      domEl.removeEventListener("wheel", onWheel);

      if (threeTextureHandlesRef.current?.uploadedTex) {
        threeTextureHandlesRef.current.uploadedTex.dispose();
        threeTextureHandlesRef.current.uploadedTex = null;
      }
      for (const item of disposables) {
        item.dispose();
      }
      keyLight.shadow.map?.dispose();
      activeRenderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
      threeTextureHandlesRef.current = null;
    };
  }, [open, activeTab]);

  // Load / swap customer portrait texture on the 3D standee with strict async disposal guard
  useEffect(() => {
    if (!open || activeTab !== "camera") return;
    const handles = threeTextureHandlesRef.current;
    if (!handles) return;

    if (!effectivePreviewUrl) {
      if (handles.uploadedTex) {
        handles.uploadedTex.dispose();
        handles.uploadedTex = null;
      }
      handles.subjectMat.map = handles.defaultTex;
      handles.subjectMat.needsUpdate = true;
      handles.subjectGroup.scale.set(1, 1, 1);
      return;
    }

    let disposed = false;
    const loader = new THREE.TextureLoader();
    loader.load(effectivePreviewUrl, (loadedTexture) => {
      if (disposed || threeTextureHandlesRef.current !== handles) {
        loadedTexture.dispose();
        return;
      }
      loadedTexture.colorSpace = THREE.SRGBColorSpace;
      if (handles.uploadedTex) {
        handles.uploadedTex.dispose();
      }
      handles.uploadedTex = loadedTexture;
      handles.subjectMat.map = loadedTexture;
      handles.subjectMat.needsUpdate = true;

      const img = loadedTexture.image as
        | { width?: number; height?: number }
        | undefined;
      if (img?.width && img?.height) {
        const aspect = img.width / img.height;
        const targetW = Math.max(0.54, Math.min(1.06, 1.02 * aspect));
        handles.subjectGroup.scale.set(targetW / 0.76, 1, 1);
      }
    });

    return () => {
      disposed = true;
    };
  }, [open, activeTab, effectivePreviewUrl]);

  // Draw 2D Spherical Dual-Light & Kelvin Stage when activeTab === "lighting"
  useEffect(() => {
    if (!open || activeTab !== "lighting") return;
    const canvas = lightCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const cx = W / 2;
    const cy = H / 2;
    const stageR = LIGHT_STAGE_R;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#0E0E11";
    ctx.fillRect(0, 0, W, H);

    // Concentric spherical elevation/azimuth rings
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.lineWidth = 1;
    for (const ratio of [0.36, 0.7, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, stageR * ratio, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - stageR, cy);
    ctx.lineTo(cx + stageR, cy);
    ctx.moveTo(cx, cy - stageR);
    ctx.lineTo(cx, cy + stageR);
    ctx.stroke();

    ctx.fillStyle = "rgba(158,158,166,0.75)";
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("高位顶光 / 逆光区", cx, cy - stageR - 6);
    ctx.fillText("低位底光 / 仰光区", cx, cy + stageR + 13);
    ctx.textAlign = "left";
    ctx.fillText("R +90°", cx + stageR + 6, cy + 3);
    ctx.textAlign = "right";
    ctx.fillText("-90° L", cx - stageR - 6, cy + 3);
    ctx.restore();

    const mainCoord = lightAnglesToStageCoords(
      lightingParams.mainAzimuth,
      lightingParams.mainElevation
    );
    const fillCoord = lightAnglesToStageCoords(
      lightingParams.fillAzimuth ?? 45,
      lightingParams.fillElevation ?? 0
    );

    const subjectR = stageR * 0.48;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, subjectR, 0, Math.PI * 2);
    ctx.clip();

    const previewImg = effectivePreviewUrl ? stageImageEl : null;
    if (previewImg && previewImg.naturalWidth > 0) {
      const scale = Math.max(
        (subjectR * 2) / previewImg.naturalWidth,
        (subjectR * 2) / previewImg.naturalHeight
      );
      const dw = previewImg.naturalWidth * scale;
      const dh = previewImg.naturalHeight * scale;
      ctx.drawImage(previewImg, cx - dw / 2, cy - dh / 2, dw, dh);
      ctx.fillStyle = "rgba(0,0,0,0.34)";
      ctx.fillRect(cx - subjectR, cy - subjectR, subjectR * 2, subjectR * 2);
    } else {
      // Shaded 3D sphere bust proxy
      const mainRgb = kelvinToRgb(lightingParams.colorTempK);
      const hx = cx + mainCoord.x * subjectR * 0.58;
      const hy = cy + mainCoord.y * subjectR * 0.58;
      const grad = ctx.createRadialGradient(
        hx,
        hy,
        subjectR * 0.08,
        cx,
        cy,
        subjectR
      );
      grad.addColorStop(0, `rgba(${mainRgb.r},${mainRgb.g},${mainRgb.b},0.62)`);
      grad.addColorStop(0.55, "#232328");
      grad.addColorStop(1, "#0B0B0D");
      ctx.fillStyle = grad;
      ctx.fillRect(cx - subjectR, cy - subjectR, subjectR * 2, subjectR * 2);

      ctx.strokeStyle = "rgba(255,255,255,0.2)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.ellipse(
        cx,
        cy - subjectR * 0.1,
        subjectR * 0.32,
        subjectR * 0.42,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(
        cx,
        cy + subjectR * 0.72,
        subjectR * 0.72,
        subjectR * 0.4,
        0,
        Math.PI,
        Math.PI * 2
      );
      ctx.stroke();
    }

    const paintLightWash = (
      coord: { x: number; y: number },
      kelvin: number,
      alpha: number,
      spreadFactor: number
    ) => {
      const rgb = kelvinToRgb(kelvin);
      const lx = cx + coord.x * subjectR * 0.92;
      const ly = cy + coord.y * subjectR * 0.92;
      const rad = subjectR * spreadFactor;
      const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, rad);
      g.addColorStop(0, `rgba(${rgb.r},${rgb.g},${rgb.b},${alpha})`);
      g.addColorStop(0.58, `rgba(${rgb.r},${rgb.g},${rgb.b},${alpha * 0.28})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalCompositeOperation = "screen";
      ctx.fillStyle = g;
      ctx.fillRect(cx - subjectR, cy - subjectR, subjectR * 2, subjectR * 2);
      ctx.globalCompositeOperation = "source-over";
    };

    const spreadFactor =
      lightingParams.quality === "soft"
        ? 1.55
        : lightingParams.quality === "hard"
          ? 0.95
          : 1.2;

    paintLightWash(mainCoord, lightingParams.colorTempK, 0.62, spreadFactor);
    if (lightingParams.fillEnabled) {
      paintLightWash(
        fillCoord,
        lightingParams.fillColorTempK ?? 5600,
        0.34,
        1.45
      );
    }

    // Special gobo / optical overlay cue
    if (lightingParams.specialEffect === "blinds") {
      ctx.fillStyle = "rgba(0,0,0,0.42)";
      for (let y = -subjectR; y < subjectR; y += 14) {
        ctx.fillRect(cx - subjectR, cy + y, subjectR * 2, 5);
      }
    } else if (lightingParams.specialEffect === "dappled") {
      ctx.fillStyle = "rgba(0,0,0,0.34)";
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(
          cx + Math.cos(i * 1.15) * subjectR * 0.42,
          cy + Math.sin(i * 1.55) * subjectR * 0.42,
          10 + (i % 3) * 4,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    } else if (lightingParams.specialEffect === "ripple") {
      ctx.strokeStyle = "rgba(220,245,255,0.24)";
      ctx.lineWidth = 1.2;
      for (let r = 10; r < subjectR; r += 13) {
        ctx.beginPath();
        ctx.arc(
          cx + mainCoord.x * 12,
          cy + mainCoord.y * 12,
          r,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }
    }

    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, subjectR, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Draw high-contrast directional ray beams with dark halo backing
    const drawRayBeam = (
      coord: { x: number; y: number },
      tag: "M" | "F",
      selected: boolean
    ) => {
      const hx = cx + coord.x * stageR;
      const hy = cy + coord.y * stageR;
      const strokeHex = tag === "M" ? "#C89352" : "#7CA8D8";

      ctx.save();
      ctx.strokeStyle = "rgba(17,17,19,0.75)";
      ctx.lineWidth = selected ? 3.4 : 2.6;
      ctx.setLineDash(tag === "F" ? [3, 3] : []);
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(cx, cy);
      ctx.stroke();

      ctx.strokeStyle = strokeHex;
      ctx.globalAlpha = selected ? 0.95 : 0.65;
      ctx.lineWidth = selected ? 1.8 : 1.2;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.restore();
    };

    if (lightingParams.fillEnabled) {
      drawRayBeam(fillCoord, "F", activeLightNode === "fill");
    }
    drawRayBeam(mainCoord, "M", activeLightNode === "main");
  }, [
    open,
    activeTab,
    lightingParams,
    activeLightNode,
    effectivePreviewUrl,
    stageImageEl,
  ]);

  const updateLightFromCanvasEvent = useCallback(
    (clientX: number, clientY: number, target: "main" | "fill") => {
      const canvas = lightCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const px = (clientX - rect.left) * scaleX;
      const py = (clientY - rect.top) * scaleY;
      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      const stageR = LIGHT_STAGE_R;

      let nx = (px - cx) / stageR;
      let ny = (py - cy) / stageR;
      const dist = Math.hypot(nx, ny);
      if (dist > 1) {
        nx /= dist;
        ny /= dist;
      }

      const angles = lightStageCoordsToAngles(nx, ny);
      setLightingParams((prev) =>
        target === "main"
          ? {
              ...prev,
              mainAzimuth: angles.azimuth,
              mainElevation: angles.elevation,
            }
          : {
              ...prev,
              fillEnabled: true,
              fillAzimuth: angles.azimuth,
              fillElevation: angles.elevation,
            }
      );
      setLightingEnabled(true);
    },
    []
  );

  const handleLightCanvasPointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>
  ) => {
    e.stopPropagation();
    const canvas = lightCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) * canvas.width) / rect.width;
    const py = ((e.clientY - rect.top) * canvas.height) / rect.height;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const stageR = LIGHT_STAGE_R;

    let chosen: "main" | "fill" = activeLightNode;
    if (lightingParams.fillEnabled) {
      const mCoord = lightAnglesToStageCoords(
        lightingParams.mainAzimuth,
        lightingParams.mainElevation
      );
      const fCoord = lightAnglesToStageCoords(
        lightingParams.fillAzimuth ?? 45,
        lightingParams.fillElevation ?? 0
      );
      const dMain = Math.hypot(
        px - (cx + mCoord.x * stageR),
        py - (cy + mCoord.y * stageR)
      );
      const dFill = Math.hypot(
        px - (cx + fCoord.x * stageR),
        py - (cy + fCoord.y * stageR)
      );
      if (dFill < 24 && dFill < dMain) {
        chosen = "fill";
      } else if (dMain < 24) {
        chosen = "main";
      }
    } else {
      chosen = "main";
    }

    setActiveLightNode(chosen);
    draggingLightRef.current = chosen;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateLightFromCanvasEvent(e.clientX, e.clientY, chosen);
  };

  const handleLightCanvasPointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>
  ) => {
    if (!draggingLightRef.current) return;
    updateLightFromCanvasEvent(e.clientX, e.clientY, draggingLightRef.current);
  };

  const handleLightCanvasPointerUp = (
    e: React.PointerEvent<HTMLCanvasElement>
  ) => {
    if (!draggingLightRef.current) return;
    draggingLightRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const updateKelvinFromClientX = useCallback(
    (clientX: number) => {
      const bar = kelvinBarRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const nextK = Math.round((2800 + ratio * (8000 - 2800)) / 100) * 100;
      setLightingParams((prev) =>
        activeLightNode === "fill" && prev.fillEnabled
          ? { ...prev, fillColorTempK: nextK }
          : { ...prev, colorTempK: nextK }
      );
      setLightingEnabled(true);
    },
    [activeLightNode]
  );

  const compiled = useMemo(
    () =>
      compileOpticalPrompt({
        camera: cameraEnabled ? cameraParams : undefined,
        lighting: lightingEnabled ? lightingParams : undefined,
      }),
    [cameraEnabled, cameraParams, lightingEnabled, lightingParams]
  );

  if (!open || typeof document === "undefined") return null;

  const activeKelvin =
    activeLightNode === "fill" && lightingParams.fillEnabled
      ? (lightingParams.fillColorTempK ?? 5600)
      : lightingParams.colorTempK;
  const kelvinRatio = Math.min(
    1,
    Math.max(0, (activeKelvin - 2800) / (8000 - 2800))
  );

  const mainStageCoord = lightAnglesToStageCoords(
    lightingParams.mainAzimuth,
    lightingParams.mainElevation
  );
  const fillStageCoord = lightAnglesToStageCoords(
    lightingParams.fillAzimuth ?? 45,
    lightingParams.fillElevation ?? 0
  );
  const mainNodePos = {
    left: LIGHT_CANVAS_W / 2 + mainStageCoord.x * LIGHT_STAGE_R,
    top: LIGHT_CANVAS_H / 2 + mainStageCoord.y * LIGHT_STAGE_R,
  };
  const fillNodePos = {
    left: LIGHT_CANVAS_W / 2 + fillStageCoord.x * LIGHT_STAGE_R,
    top: LIGHT_CANVAS_H / 2 + fillStageCoord.y * LIGHT_STAGE_R,
  };

  const handleUploadPreview = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const dataUrl = await fileToDataUrl(files[0]);
    if (dataUrl) {
      setCustomPreviewUrl(dataUrl);
    }
  };

  const handleReset = () => {
    setCameraParams(DEFAULT_CAMERA_OPTICAL_PARAMS);
    setLightingParams(DEFAULT_LIGHTING_OPTICAL_PARAMS);
    setCameraEnabled(true);
    setLightingEnabled(true);
    setActiveLightNode("main");
  };

  const handleConfirm = () => {
    onConfirm({
      cameraEnabled,
      lightingEnabled,
      camera: cameraParams,
      lighting: lightingParams,
      compiled,
    });
    onClose();
  };

  return createPortal(
    <div
      data-kada-overlay="true"
      className="fixed inset-0 z-[75]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="光学机位与双灯布光仪"
        className="fixed right-3 top-[80px] z-[76] flex max-h-[calc(100vh-108px)] w-[520px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[3px] border border-[#2E2E34] bg-[#18181A] text-[#E4E4E8] shadow-[0_16px_40px_rgba(0,0,0,0.78)]"
      >
        {/* Header Bar */}
        <div className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-b border-[#0B0B0C] bg-[#1B1B1D] px-2.5">
          <SegmentedControl<OpticalTab>
            size="xs"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              {
                value: "camera",
                label: "3D 光学机位",
                icon: <Camera className="h-3 w-3" />,
              },
              {
                value: "lighting",
                label: "2D 球面双光与色温",
                icon: <Sun className="h-3 w-3" />,
              },
            ]}
          />

          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => {
                void handleUploadPreview(e.target.files);
                e.target.value = "";
              }}
            />
            <DccButton
              variant="ghost"
              size="xs"
              icon={<ImagePlus className="h-3 w-3" />}
              onClick={() => fileInputRef.current?.click()}
              title="将自定义参考图贴入机位/布光舞台预览"
            >
              预览贴图
            </DccButton>
            <DccButton
              variant="ghost"
              size="xs"
              icon={<RotateCcw className="h-3 w-3" />}
              onClick={handleReset}
              title="重置机位与布光默认值"
            >
              复位
            </DccButton>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭光学机位器"
              className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-[2px] text-[#8E8E96] hover:bg-[#26262A] hover:text-[#E4E4E8]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Main Two-Column Inspector Body */}
        <div className="grid min-h-0 flex-1 grid-cols-[236px_1fr] overflow-y-auto border-b border-[#0B0B0C]">
          {/* Left Interactive Stage (Three.js Director Overview or 2D Dual-Light Sphere) */}
          <div className="relative flex flex-col border-r border-[#0B0B0C] bg-[#0E0E11]">
            {activeTab === "camera" ? (
              <div className="relative h-[264px] w-full">
                <div
                  ref={threeMountRef}
                  className="h-full w-full cursor-grab active:cursor-grabbing touch-none"
                />
                {webglError && (
                  <div className="absolute inset-0 flex items-center justify-center bg-[#111113]/95 p-4 text-center text-[11px] text-[#9E9EA6]">
                    {webglError}
                  </div>
                )}
                <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-[2px] border border-[#2A2A2E] bg-[#111113]/85 px-1.5 py-0.5 text-[10px] text-[#DCDCE0] dcc-mono">
                  <span>方位 {cameraParams.azimuth}°</span>
                  <span className="text-[#4A4A52]">|</span>
                  <span>
                    俯仰{" "}
                    {cameraParams.elevation > 0
                      ? `+${cameraParams.elevation}°`
                      : `${cameraParams.elevation}°`}
                  </span>
                </div>
                <div className="pointer-events-none absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between gap-1 text-[10px]">
                  <span className="rounded-[2px] bg-[#111113]/85 px-1.5 py-0.5 text-[#DCDCE0] border border-[#2A2A2E] truncate">
                    拖拽旋转机位 · 滚轮切景别
                  </span>
                  <span className="dcc-mono shrink-0 rounded-[2px] bg-[#111113]/85 px-1.5 py-0.5 text-[#DCDCE0] border border-[#2A2A2E]">
                    <span className="text-[#C89352]">{cameraParams.focalMm}mm</span>
                  </span>
                </div>
              </div>
            ) : (
              <div className="relative flex h-[264px] w-full flex-col items-center justify-center">
                <div className="relative h-[240px] w-[236px]">
                  <canvas
                    ref={lightCanvasRef}
                    width={LIGHT_CANVAS_W}
                    height={LIGHT_CANVAS_H}
                    onPointerDown={handleLightCanvasPointerDown}
                    onPointerMove={handleLightCanvasPointerMove}
                    onPointerUp={handleLightCanvasPointerUp}
                    onPointerCancel={handleLightCanvasPointerUp}
                    className="h-[240px] w-[236px] cursor-crosshair touch-none"
                  />

                  {/* High-contrast Fill Light Node F (Cold Steel Blue) */}
                  {lightingParams.fillEnabled && (
                    <span
                      style={{
                        left: `${fillNodePos.left}px`,
                        top: `${fillNodePos.top}px`,
                      }}
                      className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-full bg-[#7CA8D8] text-[#111113] border-2 border-[#111113] shadow dcc-mono text-[10px] font-bold leading-none transition-transform ${
                        activeLightNode === "fill"
                          ? "h-[22px] w-[22px] ring-1 ring-white"
                          : "h-[19px] w-[19px]"
                      }`}
                    >
                      F
                    </span>
                  )}

                  {/* High-contrast Main Light Node M (Tungsten Gold) */}
                  <span
                    style={{
                      left: `${mainNodePos.left}px`,
                      top: `${mainNodePos.top}px`,
                    }}
                    className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-full bg-[#C89352] text-[#111113] border-2 border-[#111113] shadow dcc-mono text-[10px] font-bold leading-none transition-transform ${
                      activeLightNode === "main"
                        ? "h-[22px] w-[22px] ring-1 ring-white"
                        : "h-[19px] w-[19px]"
                    }`}
                  >
                    M
                  </span>
                </div>

                <div className="flex h-[24px] w-full items-center justify-between border-t border-[#1E1E22] bg-[#111113] px-2 text-[10px] text-[#8E8E96] dcc-mono">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[#C89352] border border-[#111113]" />
                    <span>
                      主光M: {lightingParams.mainAzimuth}° /{" "}
                      {lightingParams.mainElevation}°
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {lightingParams.fillEnabled ? (
                      <>
                        <span className="h-2 w-2 rounded-full bg-[#7CA8D8] border border-[#111113]" />
                        <span>辅光F: {lightingParams.fillAzimuth ?? 45}°</span>
                      </>
                    ) : (
                      <span>单主光</span>
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Right Discrete Controls */}
          <div className="flex h-[264px] flex-col justify-between overflow-y-auto bg-[#1B1B1D] p-2.5 space-y-2.5">
            {activeTab === "camera" ? (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-[#B4B4BC]">水平方位角</span>
                    <span className="dcc-mono text-[10px] text-[#C89352]">
                      {cameraParams.azimuth}°
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {CAMERA_AZIMUTH_PRESETS.map((p) => {
                      const active =
                        Math.abs(cameraParams.azimuth - p.angle) <= 8;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setCameraParams((prev) => ({
                              ...prev,
                              azimuth: p.angle,
                            }));
                            setCameraEnabled(true);
                          }}
                          className={`h-[22px] rounded-[2px] border px-1 text-[10px] transition-colors ${
                            active
                              ? "border-[#C89352] bg-[#C89352]/16 text-[#F0F0F4]"
                              : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#DCDCE0]"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-[#B4B4BC]">垂直俯仰角</span>
                    <span className="dcc-mono text-[10px] text-[#C89352]">
                      {cameraParams.elevation > 0
                        ? `+${cameraParams.elevation}°`
                        : `${cameraParams.elevation}°`}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {CAMERA_ELEVATION_PRESETS.map((p) => {
                      const active =
                        Math.abs(cameraParams.elevation - p.angle) <= 5;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setCameraParams((prev) => ({
                              ...prev,
                              elevation: p.angle,
                            }));
                            setCameraEnabled(true);
                          }}
                          className={`h-[22px] rounded-[2px] border px-1 text-[10px] transition-colors ${
                            active
                              ? "border-[#C89352] bg-[#C89352]/16 text-[#F0F0F4]"
                              : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#DCDCE0]"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    构图景别
                  </span>
                  <SegmentedControl<FramingOption>
                    size="xs"
                    fullWidth
                    value={cameraParams.framing}
                    onChange={(framing) => {
                      setCameraParams((prev) => ({ ...prev, framing }));
                      setCameraEnabled(true);
                    }}
                    options={CAMERA_FRAMING_OPTIONS.map((f) => ({
                      value: f.id,
                      label: f.label,
                      title: f.promptDesc,
                    }))}
                  />
                </div>

                <div className="space-y-1">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    光学焦段
                  </span>
                  <SegmentedControl<`${FocalLengthOption}`>
                    size="xs"
                    fullWidth
                    value={`${cameraParams.focalMm}`}
                    onChange={(val) => {
                      setCameraParams((prev) => ({
                        ...prev,
                        focalMm: Number(val) as FocalLengthOption,
                      }));
                      setCameraEnabled(true);
                    }}
                    options={CAMERA_FOCAL_OPTIONS.map((f) => ({
                      value: `${f.mm}` as `${FocalLengthOption}`,
                      label: `${f.mm}mm`,
                      title: f.promptDesc,
                    }))}
                  />
                </div>
              </>
            ) : (
              <>
                {/* Active Light Target & Fill Toggle */}
                <div className="flex items-center justify-between gap-2">
                  <SegmentedControl<"main" | "fill">
                    size="xs"
                    value={activeLightNode}
                    onChange={(node) => {
                      setActiveLightNode(node);
                      if (node === "fill" && !lightingParams.fillEnabled) {
                        setLightingParams((prev) => ({
                          ...prev,
                          fillEnabled: true,
                        }));
                      }
                    }}
                    options={[
                      { value: "main", label: "主光 (M)" },
                      { value: "fill", label: "辅光 (F)" },
                    ]}
                  />
                  <DccCheckbox
                    checked={lightingParams.fillEnabled}
                    onChange={(checked) => {
                      setLightingParams((prev) => ({
                        ...prev,
                        fillEnabled: checked,
                      }));
                      if (!checked && activeLightNode === "fill") {
                        setActiveLightNode("main");
                      }
                      setLightingEnabled(true);
                    }}
                    label="双灯补光"
                  />
                </div>

                {/* Kelvin Spectrum Strip + Preset Buttons */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-[#B4B4BC]">
                      {activeLightNode === "fill" && lightingParams.fillEnabled
                        ? "辅光色温"
                        : "主光色温"}{" "}
                      (2800K~8000K)
                    </span>
                    <span className="dcc-mono text-[11px] text-[#C89352]">
                      {activeKelvin}K
                    </span>
                  </div>

                  {/* True Kelvin Color Spectrum Picker Strip */}
                  <div
                    ref={kelvinBarRef}
                    role="slider"
                    tabIndex={0}
                    aria-label="色温开尔文光谱"
                    aria-valuemin={2800}
                    aria-valuemax={8000}
                    aria-valuenow={activeKelvin}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      draggingKelvinRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      updateKelvinFromClientX(e.clientX);
                    }}
                    onPointerMove={(e) => {
                      if (draggingKelvinRef.current) {
                        updateKelvinFromClientX(e.clientX);
                      }
                    }}
                    onPointerUp={(e) => {
                      draggingKelvinRef.current = false;
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    className="relative h-[12px] w-full cursor-ew-resize rounded-[2px] border border-[#2C2C32] touch-none"
                    style={{
                      background:
                        "linear-gradient(90deg, #ff9b3d 0%, #ffd195 28%, #fff6ed 50%, #dce8ff 76%, #9ec0ff 100%)",
                    }}
                  >
                    <div
                      className="pointer-events-none absolute top-[-2px] h-[14px] w-[5px] -translate-x-1/2 rounded-[1px] border border-[#111113] bg-[#FFFFFF] shadow"
                      style={{ left: `${kelvinRatio * 100}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-1 pt-0.5">
                    {KELVIN_PRESETS.map((preset) => {
                      const active = Math.abs(activeKelvin - preset.k) <= 180;
                      return (
                        <button
                          key={preset.k}
                          type="button"
                          onClick={() => {
                            setLightingParams((prev) =>
                              activeLightNode === "fill" && prev.fillEnabled
                                ? { ...prev, fillColorTempK: preset.k }
                                : { ...prev, colorTempK: preset.k }
                            );
                            setLightingEnabled(true);
                          }}
                          className={`h-[20px] rounded-[2px] border px-1 text-[10px] dcc-mono transition-colors ${
                            active
                              ? "border-[#C89352] bg-[#C89352]/16 text-[#F0F0F4]"
                              : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:text-[#DCDCE0]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Light Quality */}
                <div className="space-y-1">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    灯具光质
                  </span>
                  <SegmentedControl<LightQualityOption>
                    size="xs"
                    fullWidth
                    value={lightingParams.quality}
                    onChange={(quality) => {
                      setLightingParams((prev) => ({ ...prev, quality }));
                      setLightingEnabled(true);
                    }}
                    options={LIGHT_QUALITY_OPTIONS.map((q) => ({
                      value: q.id,
                      label: q.shortLabel,
                      title: q.desc,
                    }))}
                  />
                </div>

                {/* 7 Special Light Effects + Normal */}
                <div className="space-y-1">
                  <span className="block text-[11px] text-[#B4B4BC]">
                    光效氛围预设
                  </span>
                  <div className="grid grid-cols-4 gap-1">
                    {SPECIAL_LIGHT_EFFECT_PRESETS.map((eff) => {
                      const active =
                        (lightingParams.specialEffect ?? "none") === eff.id;
                      return (
                        <button
                          key={eff.id}
                          type="button"
                          title={eff.promptDesc || "标准商业柔光棚拍"}
                          onClick={() => {
                            setLightingParams((prev) => ({
                              ...prev,
                              specialEffect: eff.id as SpecialLightEffect,
                            }));
                            setLightingEnabled(true);
                          }}
                          className={`h-[21px] rounded-[2px] border px-1 text-[10px] transition-colors ${
                            active
                              ? "border-[#C89352] bg-[#C89352]/16 text-[#F0F0F4]"
                              : "border-[#262629] bg-[#111113] text-[#9E9EA6] hover:border-[#3A3A40] hover:text-[#DCDCE0]"
                          }`}
                        >
                          {eff.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Honest Compiled Prompt Readout & Confirm Footer */}
        <div className="flex shrink-0 flex-col gap-2 bg-[#141416] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <DccCheckbox
                checked={cameraEnabled}
                onChange={setCameraEnabled}
                label="挂载 3D 机位指令"
              />
              <DccCheckbox
                checked={lightingEnabled}
                onChange={setLightingEnabled}
                label="挂载 2D 布光指令"
              />
            </div>
            <span className="dcc-mono truncate rounded-[2px] border border-[#2C2C30] bg-[#111113] px-1.5 py-0.5 text-[10px] text-[#C89352]">
              {compiled.chipLabel}
            </span>
          </div>

          <div className="max-h-[64px] overflow-y-auto rounded-[2px] border border-[#242428] bg-[#111113] px-2 py-1.5 text-[11px] leading-[15px] text-[#B8B8C0]">
            <span className="mr-1 text-[10px] font-medium text-[#7E7E86]">
              [透明提示词回显]
            </span>
            {compiled.promptClause ||
              "（未勾选任何机位或布光子句，点击应用将清除已挂载胶囊）"}
          </div>

          <div className="flex items-center justify-end gap-1.5">
            <DccButton variant="ghost" size="sm" onClick={onClose}>
              取消
            </DccButton>
            <DccButton variant="accent" size="sm" onClick={handleConfirm}>
              {cameraEnabled || lightingEnabled
                ? "确认挂载光学指令胶囊"
                : "移除光学指令胶囊"}
            </DccButton>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
