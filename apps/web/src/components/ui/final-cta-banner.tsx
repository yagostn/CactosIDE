"use client";

import { useEffect, useRef, type CSSProperties } from "react";

const STYLE_ID = "final-cta-banner-styles";
const STYLES = `
.gradient-blinds-container {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.gradient-blinds-canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.fcb-section {
  --cta-void: #060b08;
  --cta-ink: #f4f7f4;
  --cta-paper: #080b09;
  --cta-signal: #43d99a;
  --cta-signal-soft: #67f0b2;
  --cta-muted: #9aa69f;
  --cta-border: rgba(67, 217, 154, 0.25);

  position: relative;
  z-index: 2;
  background: transparent;
  color: var(--cta-ink);
  padding: clamp(3rem, 7vw, 5rem) var(--page-gutter, 1.25rem) clamp(3.5rem, 8vw, 6rem);
}

.fcb-banner {
  --cta-pad-y: clamp(1.5rem, 8cqh, 3.8rem);
  --cta-pad-x: clamp(1.4rem, 5cqw, 3.5rem);
  --cta-gap: clamp(0.5rem, 2.8cqh, 1.1rem);
  --cta-eyebrow: clamp(0.65rem, 1.35cqw, 0.72rem);
  --cta-heading: clamp(1.65rem, 4.2cqw + 1.2cqh, 3.1rem);
  --cta-body: clamp(0.85rem, 1.3cqw + 0.5cqh, 1.05rem);
  --cta-action: clamp(0.82rem, 1.2cqw + 0.4cqh, 0.94rem);
  --cta-btn-y: clamp(0.65rem, 2.2cqh, 0.95rem);
  --cta-btn-x: clamp(1.2rem, 2.8cqw, 1.6rem);

  position: relative;
  isolation: isolate;
  container-type: size;
  overflow: hidden;
  display: flex;
  align-items: flex-end;
  width: min(100%, 78rem);
  margin-inline: auto;
  aspect-ratio: 2.3 / 1;
  min-height: fit-content;
  padding: var(--cta-pad-y) var(--cta-pad-x);
  border-radius: clamp(1.1rem, 2.4cqw, 1.5rem);
  background: var(--cta-void);
  border: 1px solid var(--cta-border);
  color: var(--cta-ink);
  box-shadow:
    0 1px 0 rgba(67, 217, 154, 0.25) inset,
    0 24px 60px rgba(0, 0, 0, 0.7),
    0 0 50px rgba(67, 217, 154, 0.12);
}

.fcb-blinds {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: auto;
  border-radius: inherit;
  overflow: hidden;
}

.fcb-blindsCanvas {
  position: absolute !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  display: block;
  mix-blend-mode: normal !important;
}

.fcb-scrim {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  border-radius: inherit;
  background:
    linear-gradient(
      105deg,
      rgba(6, 11, 8, 0.92) 0%,
      rgba(6, 11, 8, 0.72) 45%,
      rgba(6, 11, 8, 0.35) 100%
    ),
    radial-gradient(
      85% 75% at 82% 48%,
      rgba(67, 217, 154, 0.22),
      transparent 64%
    );
}

.fcb-copy {
  position: relative;
  z-index: 2;
  width: min(100%, 38rem);
  max-width: 60cqw;
  display: grid;
  gap: var(--cta-gap);
  pointer-events: none;
}

.fcb-copy a,
.fcb-copy button {
  pointer-events: auto;
}

.fcb-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 0.7rem;
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--cta-eyebrow);
  font-weight: 600;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--cta-signal);
}

.fcb-eyebrowRule {
  width: clamp(1rem, 3cqw, 1.6rem);
  height: 1.5px;
  background: var(--cta-signal);
}

.fcb-heading {
  margin: 0;
  font-family: Inter, system-ui, -apple-system, sans-serif;
  font-size: var(--cta-heading);
  font-weight: 800;
  line-height: 1.08;
  letter-spacing: -0.04em;
  color: var(--cta-ink);
  text-wrap: balance;
}

.fcb-heading em {
  font-style: italic;
  font-family: Georgia, serif;
  font-weight: 400;
  color: var(--cta-signal);
}

.fcb-body {
  margin: 0;
  max-width: 36ch;
  font-family: Inter, system-ui, -apple-system, sans-serif;
  font-size: var(--cta-body);
  line-height: 1.55;
  color: var(--cta-muted);
}

.fcb-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: clamp(0.5rem, 2cqh, 0.9rem) clamp(0.75rem, 2cqw, 1.25rem);
  margin-top: clamp(0.3rem, 1.6cqh, 0.8rem);
}

.fcb-primary {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: var(--cta-btn-y) var(--cta-btn-x);
  border-radius: 12px;
  background: var(--cta-signal);
  color: #07120c;
  font-family: Inter, system-ui, sans-serif;
  font-size: var(--cta-action);
  font-weight: 700;
  letter-spacing: -0.01em;
  text-decoration: none;
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.3) inset,
    0 12px 28px -10px rgba(67, 217, 154, 0.45);
  transition:
    background 180ms ease,
    transform 180ms ease,
    box-shadow 180ms ease;
  cursor: pointer;
  border: none;
}

.fcb-primary:hover {
  background: var(--cta-signal-soft);
  transform: translateY(-1.5px);
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.4) inset,
    0 16px 32px -10px rgba(103, 240, 178, 0.55);
}

.fcb-primary:focus-visible {
  outline: 2px solid var(--cta-signal);
  outline-offset: 3px;
}

.fcb-secondary {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: calc(var(--cta-btn-y) * 0.85) 0.5rem;
  color: #c0cfc5;
  font-family: Inter, system-ui, sans-serif;
  font-size: var(--cta-action);
  font-weight: 500;
  text-decoration: underline;
  text-decoration-color: rgba(67, 217, 154, 0.35);
  text-underline-offset: 0.32em;
  transition:
    color 160ms ease,
    text-decoration-color 160ms ease;
  cursor: pointer;
  background: transparent;
  border: none;
}

.fcb-secondary:hover {
  color: var(--cta-ink);
  text-decoration-color: var(--cta-signal);
}

.fcb-secondary:focus-visible {
  outline: 2px solid var(--cta-signal);
  outline-offset: 3px;
  border-radius: 6px;
}

.fcb-artifacts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.fcb-artifact-btn {
  display: inline-flex;
  flex-direction: column;
  padding: 8px 14px;
  border-radius: 8px;
  background: rgba(18, 46, 32, 0.9);
  border: 1px solid rgba(67, 217, 154, 0.35);
  color: #f4f7f4;
  font-family: Inter, system-ui, sans-serif;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
  transition: all 0.2s ease;
}

.fcb-artifact-btn:hover {
  background: rgba(28, 68, 48, 0.95);
  border-color: #43d99a;
  transform: translateY(-1px);
}

.fcb-artifact-btn b {
  font-weight: 700;
  color: #43d99a;
}

.fcb-artifact-btn small {
  font-size: 9.5px;
  color: #8fa094;
}

@container (max-height: 22rem) {
  .fcb-eyebrow {
    letter-spacing: 0.12em;
  }

  .fcb-body {
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
}

@container (max-height: 16rem) {
  .fcb-eyebrow {
    display: none;
  }

  .fcb-body {
    -webkit-line-clamp: 1;
  }

  .fcb-actions {
    margin-top: 0;
  }
}

@media (max-width: 640px) {
  .fcb-banner {
    border-radius: 1.25rem;
    aspect-ratio: auto;
    min-height: 25rem;
    container-type: inline-size;
    --cta-heading: clamp(1.8rem, 8vw, 2.4rem);
    --cta-body: clamp(0.92rem, 3.2vw, 1.05rem);
    --cta-action: 0.92rem;
    --cta-pad-y: 2.2rem;
    --cta-pad-x: 1.5rem;
    --cta-gap: 0.9rem;
  }

  .fcb-copy {
    max-width: none;
  }

  .fcb-actions {
    flex-direction: column;
    align-items: flex-start;
    width: 100%;
  }

  .fcb-primary {
    width: 100%;
    justify-content: center;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fcb-primary {
    transition: none;
  }

  .fcb-primary:hover {
    transform: none;
  }
}
`;

function useInjectStyles() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = STYLES;
    document.head.appendChild(el);
  }, []);
}

const MAX_COLORS = 8;
const MAX_WAVES = 4;
const INTRO_SECONDS = 1.8;
const RIPPLE_SECONDS = 1.6;

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uMouse;
uniform float uAngle;
uniform float uNoise;
uniform float uBlindCount;
uniform float uSpotlightRadius;
uniform float uSpotlightSoftness;
uniform float uSpotlightOpacity;
uniform float uMirror;
uniform float uDistort;
uniform float uShineFlip;
uniform vec3 uColors[8];
uniform int uColorCount;
uniform float uLightMode;
uniform float uShine;
uniform float uRelief;
uniform float uGlow;
uniform float uSway;
uniform float uSwayTime;
uniform float uHover;
uniform vec4 uWaves[4];
uniform float uIntro;
uniform float uGrainTime;
uniform vec3 uLightColor;
uniform float uPerspective;
uniform float uGradientShift;

out vec4 outColor;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec2 rotate2D(vec2 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c) * p;
}

vec2 blindSpace(vec2 uv0) {
  float aspect = uResolution.x / uResolution.y;
  vec2 p = uv0 * 2.0 - 1.0;
  p.x *= aspect;
  vec2 pr = rotate2D(p, uAngle);
  pr.x /= aspect;
  vec2 uv = pr * 0.5 + 0.5;
  if (abs(uPerspective) > 0.001) {
    float k = uPerspective * 2.2;
    uv.x = (exp(k * uv.x) - 1.0) / (exp(k) - 1.0);
  }
  if (uDistort > 0.0) {
    float a = uv.y * 6.0;
    float b = uv.x * 6.0;
    float w = 0.01 * uDistort;
    uv.x += sin(a) * w;
    uv.y += cos(b) * w;
  }
  return uv;
}

vec3 gradientColor(float t) {
  float tt = clamp(t, 0.0, 1.0);
  int count = max(uColorCount, 2);
  float scaled = tt * float(count - 1);
  int seg = min(int(floor(scaled)), count - 2);
  float f = scaled - float(seg);
  if (tt >= 1.0) return uColors[count - 1];
  return mix(uColors[seg], uColors[seg + 1], f);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv0 = frag / uResolution;
  vec2 uvMod = blindSpace(uv0);

  float count = max(uBlindCount, 1.0);
  float stripePhase = uvMod.x * count;
  float pixel = max(fwidth(stripePhase), 1e-5);

  float t = uvMod.x;
  if (uGradientShift != 0.0) {
    t = 1.0 - abs(1.0 - fract((t + uGradientShift) * 0.5) * 2.0);
  }
  if (uMirror > 0.5) {
    t = 1.0 - abs(1.0 - 2.0 * fract(t));
  }
  vec3 base = gradientColor(t);

  vec2 offset = uMouse / uResolution;
  float d = length(uv0 - offset);
  float r = max(uSpotlightRadius, 1e-4);
  float spot = (1.0 - 2.0 * pow(d / r, uSpotlightSoftness)) * uSpotlightOpacity;

  float slat = floor(stripePhase);
  float s = stripePhase - slat;
  float stripeAA = clamp(count * 1.25 / min(uResolution.x, uResolution.y), 0.001, 0.12);
  float edgeBlend = 1.0 - smoothstep(0.0, stripeAA, min(s, 1.0 - s));
  float across = mix(s, 0.5, edgeBlend);
  float ramp = uShineFlip > 0.5 ? 1.0 - across : across;

  float unit = min(uResolution.x, uResolution.y);
  float reach = max(uSpotlightRadius, 0.05) * unit;
  vec2 toLight = uMouse - frag;
  float nearLight = exp(-dot(toLight, toLight) / (reach * reach));

  float tilt = 0.0;
  float pulse = 0.0;
  if (uSway > 0.0) {
    tilt += uSway * 0.5 * sin(uSwayTime * 0.9 + slat * 0.55) * (0.6 + 0.4 * sin(uSwayTime * 0.37 + slat * 0.21));
  }
  tilt += uHover * nearLight * 0.7;
  for (int i = 0; i < 4; i++) {
    vec4 wave = uWaves[i];
    if (wave.w <= 0.0) continue;
    float age = uTime - wave.z;
    if (age < 0.0 || age > ${RIPPLE_SECONDS.toFixed(2)}) continue;
    float life = age / ${RIPPLE_SECONDS.toFixed(2)};
    vec2 origin = blindSpace(wave.xy / uResolution);
    float slats = abs(slat + 0.5 - origin.x * count);
    float front = age * max(count, 4.0) * 0.95;
    float k = (slats - front) / (0.8 + life * 1.2);
    float along = (uvMod.y - origin.y) / max(0.42 + life * 0.5, 0.01);
    float fade = (1.0 - life) * (1.0 - life);
    float ring = exp(-k * k) * exp(-along * along) * fade * smoothstep(0.0, 0.2, age);
    tilt += ring * 0.9;
    pulse += ring;
  }
  if (uIntro < 1.0) {
    float settle = smoothstep(0.0, 1.0, clamp(uIntro * 1.5 - uv0.x * 0.5, 0.0, 1.0));
    tilt -= (1.0 - settle) * 1.2;
  }

  float edge = ramp;
  float calm = 1.0 - 0.6 * clamp(spot, 0.0, 1.0);
  ramp = pow(clamp(ramp, 0.0, 1.0), exp(tilt * 0.9));
  ramp *= 1.0 - 0.3 * min(pulse, 1.0) * calm;
  float crease = uRelief * 0.38 * smoothstep(0.62, 1.0, ramp);
  float sheen = uShine * exp(-pow((edge - 0.035) / 0.07, 2.0)) * (0.3 + 0.7 * nearLight) * (1.0 - edgeBlend);

  vec3 lit = spot > 0.0 ? uLightColor * spot : vec3(spot);
  lit += uLightColor * min(pulse, 1.0) * 0.35 * calm;
  vec3 revealSignal = lit + base - vec3(ramp + crease);

  vec3 haze = base * uGlow * 0.4 * smoothstep(0.0, 1.0, spot) * (0.4 + 0.6 * ramp);
  vec3 col = revealSignal + haze + mix(base, uLightColor, 0.45) * sheen * 0.7;
  vec3 over = max(col - 0.8, 0.0);
  col = min(col, vec3(0.8)) + 0.2 * (1.0 - exp(-over / 0.2));
  float luma = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
  float grain = 0.5 * (hash(frag + uGrainTime) + hash(frag.yx + uGrainTime * 1.7)) - 0.5;
  col += grain * uNoise * (0.45 + 0.55 * smoothstep(0.0, 0.5, luma));

  float presence = smoothstep(0.0, 0.65, uIntro);
  col = col * presence;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const compile = (
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
};

const link = (gl: WebGL2RenderingContext) => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, "");
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
};

const hexToRGB = (hex: string) => {
  const c = String(hex || "")
    .replace("#", "")
    .padEnd(6, "0");
  const r = parseInt(c.slice(0, 2), 16) / 255;
  const g = parseInt(c.slice(2, 4), 16) / 255;
  const b = parseInt(c.slice(4, 6), 16) / 255;
  return [r || 0, g || 0, b || 0];
};

const prepStops = (stops?: string[]) => {
  const base = (
    stops && stops.length ? stops : ["#67f0b2", "#43d99a", "#1b4d36", "#08150f"]
  ).slice(0, MAX_COLORS);
  if (base.length === 1) base.push(base[0]);
  while (base.length < MAX_COLORS) base.push(base[base.length - 1]);
  const flat = new Float32Array(MAX_COLORS * 3);
  for (let i = 0; i < MAX_COLORS; i++) flat.set(hexToRGB(base[i]), i * 3);
  const count = Math.max(2, Math.min(MAX_COLORS, stops?.length ?? 4));
  return { flat, count };
};

interface GradientBlindsProps {
  className?: string;
  style?: CSSProperties;
  dpr?: number;
  paused?: boolean;
  gradientColors?: string[];
  angle?: number;
  noise?: number;
  blindCount?: number;
  blindMinWidth?: number;
  mouseDampening?: number;
  mirrorGradient?: boolean;
  spotlightRadius?: number;
  spotlightSoftness?: number;
  spotlightOpacity?: number;
  distortAmount?: number;
  shineDirection?: "left" | "right";
  lightColor?: string;
  perspective?: number;
  gradientSpeed?: number;
  shine?: number;
  relief?: number;
  glow?: number;
  sway?: number;
  speed?: number;
  hoverTilt?: number;
  clickEffect?: "ripple" | "none";
  idle?: "drift" | "center" | "stay";
  intro?: boolean;
  mixBlendMode?: CSSProperties["mixBlendMode"];
  lightMode?: boolean;
}

function GradientBlinds({
  className = "",
  style,
  dpr,
  paused = false,
  gradientColors = ["#67f0b2", "#43d99a", "#1b4d36", "#08150f"],
  angle = 20,
  noise = 0.25,
  blindCount = 18,
  blindMinWidth = 55,
  mouseDampening = 0.15,
  mirrorGradient = false,
  spotlightRadius = 0.55,
  spotlightSoftness = 1,
  spotlightOpacity = 0.9,
  distortAmount = 0.05,
  shineDirection = "left",
  lightColor = "#43d99a",
  perspective = 0,
  gradientSpeed = 0,
  shine = 0.45,
  relief = 0.5,
  glow = 0.5,
  sway = 0.35,
  speed = 1,
  hoverTilt = 0.6,
  clickEffect = "ripple",
  idle = "drift",
  intro = true,
  mixBlendMode = "normal",
  lightMode = false,
}: GradientBlindsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const colorKey = (
    gradientColors && gradientColors.length
      ? gradientColors
      : ["#67f0b2", "#43d99a", "#1b4d36", "#08150f"]
  ).join(",");
  const settings = {
    paused,
    colorKey,
    gradientColors,
    angle,
    noise: clamp(noise, 0, 2),
    blindCount: Math.max(1, blindCount || 1),
    blindMinWidth,
    mouseDampening: Math.max(0, mouseDampening),
    mirrorGradient,
    spotlightRadius,
    spotlightSoftness,
    spotlightOpacity,
    distortAmount,
    shineDirection,
    lightColor,
    perspective: clamp(perspective, -1, 1),
    gradientSpeed,
    shine: clamp(shine, 0, 2),
    relief: clamp(relief, 0, 1),
    glow: clamp(glow, 0, 2),
    sway: clamp(sway, 0, 1),
    speed: clamp(speed, 0, 4),
    hoverTilt: clamp(hoverTilt, 0, 1.5),
    clickEffect,
    idle,
    intro,
    lightMode,
    dpr,
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return undefined;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl || gl.isContextLost()) return undefined;
    const shader = link(gl);
    if (!shader) return undefined;
    const u = shader.uniforms;
    const vao = gl.createVertexArray();

    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const view = { width: 1, height: 1, ratio: 1, count: 1 };
    const pointer = { x: 0, y: 0, inside: false };
    const light = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, ready: false };
    const waves = new Float32Array(MAX_WAVES * 4);
    let waveIndex = 0;
    let hover = 0;
    let time = 0;
    let swayTime = 0;
    let shift = 0;
    let grainTime = 0;
    let introClock = settingsRef.current.intro && !reduce ? 0 : 1;
    let colorKeyCache = "";
    let colorStops = prepStops(settingsRef.current.gradientColors);
    let raf = 0;
    let last = 0;
    let visible = true;

    const blindTotal = (s: typeof settings) => {
      if (s.blindMinWidth && s.blindMinWidth > 0) {
        const byWidth = Math.max(1, Math.floor(view.width / s.blindMinWidth));
        return Math.max(
          1,
          s.blindCount ? Math.min(s.blindCount, byWidth) : byWidth,
        );
      }
      return Math.max(1, s.blindCount);
    };

    const draw = () => {
      const s = settingsRef.current;
      if (colorKeyCache !== s.colorKey) {
        colorStops = prepStops(s.gradientColors);
        colorKeyCache = s.colorKey;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(shader.program);
      gl.bindVertexArray(vao);
      gl.uniform2f(u.uResolution, canvas.width, canvas.height);
      gl.uniform1f(u.uTime, time);
      gl.uniform2f(
        u.uMouse,
        light.x * view.ratio,
        (view.height - light.y) * view.ratio,
      );
      gl.uniform1f(u.uAngle, (s.angle * Math.PI) / 180);
      gl.uniform1f(u.uNoise, s.noise);
      gl.uniform1f(u.uBlindCount, blindTotal(s));
      gl.uniform1f(u.uSpotlightRadius, s.spotlightRadius);
      gl.uniform1f(u.uSpotlightSoftness, s.spotlightSoftness);
      gl.uniform1f(u.uSpotlightOpacity, s.spotlightOpacity);
      gl.uniform1f(u.uMirror, s.mirrorGradient ? 1 : 0);
      gl.uniform1f(u.uDistort, s.distortAmount);
      gl.uniform1f(u.uShineFlip, s.shineDirection === "right" ? 1 : 0);
      gl.uniform3fv(u.uColors, colorStops.flat);
      gl.uniform1i(u.uColorCount, colorStops.count);
      gl.uniform1f(u.uLightMode, 0);
      gl.uniform1f(u.uShine, s.shine);
      gl.uniform1f(u.uRelief, s.relief);
      gl.uniform1f(u.uGlow, s.glow);
      gl.uniform1f(u.uSway, reduce ? 0 : s.sway);
      gl.uniform1f(u.uSwayTime, swayTime);
      gl.uniform1f(u.uHover, hover * s.hoverTilt);
      gl.uniform4fv(u.uWaves, waves);
      gl.uniform1f(u.uIntro, introClock);
      gl.uniform1f(u.uGrainTime, grainTime);
      gl.uniform3fv(u.uLightColor, hexToRGB(s.lightColor || "#43d99a"));
      gl.uniform1f(u.uPerspective, s.perspective);
      gl.uniform1f(u.uGradientShift, shift);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    };

    const aim = (s: typeof settings) => {
      if (pointer.inside) {
        light.tx = pointer.x;
        light.ty = pointer.y;
      } else if (s.idle === "center") {
        light.tx = view.width / 2;
        light.ty = view.height / 2;
      } else if (s.idle === "drift" && !reduce) {
        light.tx =
          view.width *
          (0.5 +
            0.22 * Math.sin(swayTime * 0.23) +
            0.05 * Math.sin(swayTime * 0.61 + 1.3));
        light.ty =
          view.height *
          (0.5 +
            0.16 * Math.sin(swayTime * 0.31 + 0.7) +
            0.04 * Math.sin(swayTime * 0.83));
      }
    };

    const follow = (s: typeof settings, dt: number) => {
      const tau = s.mouseDampening;
      if (tau <= 0) {
        light.x = light.tx;
        light.y = light.ty;
        light.vx = 0;
        light.vy = 0;
        return;
      }
      const omega = 2.4 / tau;
      const k = omega * omega;
      const c = 2 * omega;
      const steps = Math.max(1, Math.ceil(dt / 0.008));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        light.vx += (k * (light.tx - light.x) - c * light.vx) * h;
        light.vy += (k * (light.ty - light.y) - c * light.vy) * h;
        light.x += light.vx * h;
        light.y += light.vy * h;
      }
    };

    const wake = () => {
      if (!raf && visible && !document.hidden) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    };

    const resize = () => {
      const s = settingsRef.current;
      view.width = Math.max(1, container.clientWidth);
      view.height = Math.max(1, container.clientHeight);
      view.ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(view.width * view.ratio));
      canvas.height = Math.max(1, Math.round(view.height * view.ratio));
      if (!light.ready) {
        light.ready = true;
        light.x = light.tx = view.width / 2;
        light.y = light.ty = view.height / 2;
      }
      draw();
      wake();
    };

    const frame = (now: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      const s = settingsRef.current;
      const dt = last ? clamp((now - last) / 1000, 0.001, 1 / 20) : 1 / 60;
      last = now;
      if (s.paused) return;
      time += dt;
      if (!reduce) {
        swayTime += dt * s.speed;
        shift = (shift + dt * s.gradientSpeed * 0.06) % 2;
      }
      grainTime = Math.floor(time * 24) * 17.13;
      if (introClock < 1) introClock = Math.min(1, introClock + dt / INTRO_SECONDS);
      hover += ((pointer.inside ? 1 : 0) - hover) * (1 - Math.exp(-dt / 0.35));
      aim(s);
      follow(s, dt);
      for (let i = 0; i < MAX_WAVES; i++) {
        if (waves[i * 4 + 3] > 0 && time - waves[i * 4 + 2] > RIPPLE_SECONDS)
          waves[i * 4 + 3] = 0;
      }
      draw();
      const settling =
        Math.abs(light.tx - light.x) > 0.05 ||
        Math.abs(light.ty - light.y) > 0.05 ||
        Math.abs(light.vx) + Math.abs(light.vy) > 0.05 ||
        Math.abs((pointer.inside ? 1 : 0) - hover) > 0.002;
      const active =
        settling ||
        introClock < 1 ||
        waves.some((value, index) => index % 4 === 3 && value > 0) ||
        (!reduce &&
          (s.noise > 0 ||
            s.gradientSpeed !== 0 ||
            (s.sway > 0 && s.speed > 0) ||
            (s.idle === "drift" && !pointer.inside)));
      if (active) raf = requestAnimationFrame(frame);
    };

    const locate = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      return {
        x,
        y,
        inside: x >= 0 && y >= 0 && x <= rect.width && y <= rect.height,
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      const { x, y, inside } = locate(event);
      pointer.x = x;
      pointer.y = y;
      pointer.inside = inside;
      if (inside) wake();
    };

    const onPointerDown = (event: PointerEvent) => {
      const s = settingsRef.current;
      const { x, y, inside } = locate(event);
      if (!inside || reduce || s.clickEffect !== "ripple") return;
      const o = waveIndex * 4;
      waves[o] = x * view.ratio;
      waves[o + 1] = (view.height - y) * view.ratio;
      waves[o + 2] = time;
      waves[o + 3] = 1;
      waveIndex = (waveIndex + 1) % MAX_WAVES;
      wake();
    };

    const onPointerLeave = () => {
      pointer.inside = false;
      wake();
    };

    const onVisibility = () => {
      last = 0;
      wake();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    const intersection = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) wake();
    });
    intersection.observe(container);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibility);
    resize();
    wakeRef.current = wake;

    return () => {
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(shader.program);
    };
  }, []);

  useEffect(() => {
    wakeRef.current?.();
  });

  return (
    <div
      ref={containerRef}
      className={`gradient-blinds-container${className ? ` ${className}` : ""}`}
      style={{
        ...(!lightMode && mixBlendMode ? { mixBlendMode } : null),
        ...style,
      }}
    >
      <canvas
        ref={canvasRef}
        className="gradient-blinds-canvas"
        aria-hidden="true"
      />
    </div>
  );
}

export type FinalCtaArtifact = {
  platform: string;
  arch: string;
  kind?: string;
  sha256: string;
};

export type FinalCtaBannerProps = {
  eyebrow?: string;
  heading?: string;
  headingEmphasis?: string;
  body?: string;
  primaryLabel?: string;
  primaryHref?: string;
  onPrimaryClick?: (e?: React.MouseEvent) => void;
  secondaryLabel?: string;
  secondaryHref?: string;
  onSecondaryClick?: (e?: React.MouseEvent) => void;
  artifacts?: FinalCtaArtifact[];
  onArtifactDownload?: (artifact: FinalCtaArtifact) => void;
  gradientColors?: string[];
  className?: string;
};

export default function FinalCtaBanner({
  eyebrow = "DOWNLOADS AUTENTICADOS · VERSÃO DESKTOP",
  heading = "Pronto para abrir um novo workspace?",
  headingEmphasis = "Com clareza visual.",
  body = "Orquestre seus agentes locais com canvas espacial infinito, terminal PTY sem emulação e zero latência. Entre ou crie sua conta para baixar os instaladores autorizados.",
  primaryLabel = "Baixar Cactos IDE",
  primaryHref = "#downloads",
  onPrimaryClick,
  secondaryLabel = "Conhecer a documentação",
  secondaryHref = "/docs",
  onSecondaryClick,
  artifacts = [],
  onArtifactDownload,
  gradientColors = ["#67f0b2", "#43d99a", "#1b4d36", "#08150f"],
  className = "",
}: FinalCtaBannerProps) {
  useInjectStyles();

  return (
    <section
      id="downloads"
      className={`fcb-section${className ? ` ${className}` : ""}`}
      aria-labelledby="final-cta-heading"
    >
      <div className="fcb-banner">
        <div className="fcb-blinds" aria-hidden="true">
          <GradientBlinds
            className="fcb-blindsCanvas"
            style={{
              width: "100%",
              height: "100%",
              position: "absolute",
              inset: 0,
            }}
            gradientColors={gradientColors}
            angle={20}
            blindCount={18}
            blindMinWidth={55}
            spotlightRadius={0.55}
            shine={0.45}
            relief={0.5}
            glow={0.5}
            sway={0.35}
            hoverTilt={0.6}
            clickEffect="ripple"
            noise={0.25}
            shineDirection="left"
            lightColor="#43d99a"
            idle="drift"
            mixBlendMode="normal"
            lightMode={false}
            intro
          />
        </div>
        <div className="fcb-scrim" aria-hidden="true" />

        <div className="fcb-copy">
          <p className="fcb-eyebrow">
            <span className="fcb-eyebrowRule" aria-hidden="true" />
            {eyebrow}
          </p>
          <h2 id="final-cta-heading" className="fcb-heading">
            {heading} {headingEmphasis ? <em>{headingEmphasis}</em> : null}
          </h2>
          <p className="fcb-body">{body}</p>

          <div className="fcb-actions">
            <button
              type="button"
              onClick={onPrimaryClick}
              className="fcb-primary"
            >
              {primaryLabel}
              <span aria-hidden="true"> →</span>
            </button>
            <a
              href={secondaryHref}
              onClick={onSecondaryClick}
              className="fcb-secondary"
            >
              {secondaryLabel}
            </a>
          </div>

          {artifacts && artifacts.length > 0 && (
            <div className="fcb-artifacts">
              {artifacts.map((art, idx) => (
                <button
                  key={`${art.platform}-${art.arch}-${idx}`}
                  type="button"
                  className="fcb-artifact-btn"
                  onClick={() => onArtifactDownload?.(art)}
                >
                  <b>{art.platform} · {art.arch}</b>
                  <small>{art.kind ?? "Instalador"} · SHA-256 {art.sha256.slice(0, 10)}…</small>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
