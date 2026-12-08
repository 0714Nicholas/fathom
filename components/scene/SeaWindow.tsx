'use client'

import { useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { DeepSeaCanvasProps } from './DeepSeaCanvas'

// 中央の球体は、その海の「いまの水面」が映る窓。
// 風 → 波と白波、雲 → 空、雨・雪 → 降るもの、視程 → 霧、太陽の高度 → 昼・夕暮れ・夜。
// 取得した天気にないもの（雷・オーロラなど）は描かない

const vertexShader = `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // 奥行きは球の中心にそろえる。背景の粒が球の縁だけ手前に出て、切れて見えないように
    vec4 center = projectionMatrix * modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    gl_Position.z = center.z / center.w * gl_Position.w;
  }
`

const fragmentShader = `
  precision highp float;
  uniform float uTime;
  uniform float uWind;    // 0..1（18 m/s で 1）
  uniform float uRain;    // 0..1
  uniform float uSnow;    // 0..1
  uniform float uClouds;  // 0..1
  uniform float uFog;     // 0..1
  uniform float uSun;     // 太陽の高度（度）
  uniform float uReady;   // 天気が届いたら 1
  uniform float uDepth;   // 潜った深さ 0..1
  uniform float uDim;     // 文字を重ねるとき 1
  uniform float uCharge;
  uniform float uFlash;
  varying vec3 vNormal;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
    return v;
  }

  // 波の高さ。風が強いほど峰がとがる
  float waves(vec2 p) {
    float t = uTime * (0.22 + uWind * 0.35);
    float swell = sin(p.y * 0.9 + t * 1.3 + noise(p * 0.35) * 3.0) * 0.5 + 0.5;
    float chop = 1.0 - abs(noise(p * vec2(1.1, 2.0) + vec2(t * 0.7, t)) * 2.0 - 1.0);
    float fine = 1.0 - abs(noise(p * vec2(2.7, 4.6) - vec2(t, t * 0.6)) * 2.0 - 1.0);
    return swell * 0.45 + pow(chop, 1.0 + uWind) * 0.38 + fine * 0.17;
  }

  vec3 skyGradient(float h) {
    float day = smoothstep(-1.0, 14.0, uSun);
    float dusk = smoothstep(-14.0, -3.0, uSun) * (1.0 - smoothstep(2.0, 14.0, uSun));
    vec3 low = mix(vec3(0.165, 0.275, 0.385), vec3(0.66, 0.79, 0.86), day);
    vec3 high = mix(vec3(0.034, 0.078, 0.155), vec3(0.20, 0.42, 0.62), day);
    low = mix(low, vec3(0.80, 0.50, 0.36), dusk * 0.72);
    high = mix(high, vec3(0.12, 0.19, 0.34), dusk * 0.6);
    vec3 c = mix(low, high, pow(clamp(h, 0.0, 1.0), 0.6));
    // 厚い雲の下では色が抜ける
    float lum = dot(c, vec3(0.3, 0.55, 0.15));
    return mix(c, vec3(0.86, 0.96, 1.06) * lum * 0.92, smoothstep(0.45, 1.0, uClouds) * 0.78);
  }

  void main() {
    vec2 n = vNormal.xy;
    float r2 = dot(n, n);
    // ガラス玉の屈折：縁へいくほど広く映る
    vec2 p = n * (0.78 + 0.42 * r2);
    float tilt = sin(uTime * 0.21) * (0.012 + uWind * 0.035);
    p = vec2(p.x - p.y * tilt, p.y + p.x * tilt);
    float horizon = -0.04 + sin(uTime * 0.27) * (0.006 + uWind * 0.02);
    float y = p.y - horizon;
    float day = smoothstep(-6.0, 12.0, uSun);
    vec3 haze = skyGradient(0.0);
    vec3 col;

    if (y > 0.0) {
      col = skyGradient(y);
      // 雲：地平線へ向かって細かく詰まる
      vec2 cp = vec2(p.x, 1.0) / (y + 0.16) * 0.62 + vec2(uTime * (0.004 + uWind * 0.020), 0.0);
      float cover = smoothstep(0.78 - uClouds * 0.62, 1.02 - uClouds * 0.50, fbm(cp * 1.5) + 0.12);
      vec3 cloudCol = mix(skyGradient(0.05) * 1.10 + 0.015, skyGradient(0.6) * 0.95, fbm(cp * 2.3 + 7.0));
      // 星：暗くて雲のないところだけ
      vec2 sg = p * 26.0;
      vec2 sc = fract(sg) - 0.5;
      float star = smoothstep(0.16, 0.0, length(sc)) * step(0.90, hash(floor(sg)));
      star *= 0.55 + 0.45 * sin(uTime * 0.6 + hash(floor(sg) + 3.0) * 6.28);
      col += star * smoothstep(-4.0, -13.0, uSun) * smoothstep(0.04, 0.3, y) * vec3(0.75, 0.86, 1.0);
      // 太陽のにじみ
      vec2 sunP = vec2(0.22, clamp(uSun / 46.0, -0.04, 0.62));
      float sd = length(vec2(p.x, y) - sunP);
      col += vec3(1.0, 0.80, 0.58) * exp(-sd * 6.0) * smoothstep(-9.0, 4.0, uSun) * 0.42;
      col = mix(col, cloudCol, cover * 0.88);
    } else {
      float h = -y;
      float dist = 0.30 / (h + 0.022);
      vec2 w = vec2(p.x * dist * 2.0, dist * 2.0);
      float e = 0.05 + dist * 0.03;
      float h0 = waves(w);
      vec2 g = vec2(waves(w + vec2(e, 0.0)) - h0, waves(w + vec2(0.0, e)) - h0) / e;
      float amp = (0.10 + uWind * 0.55) * smoothstep(13.0, 1.5, dist);
      float facing = clamp(0.5 - g.y * amp * 1.5, 0.0, 1.0);
      float fres = mix(0.22, 0.92, pow(clamp(1.0 - h * 1.05, 0.0, 1.0), 2.2));
      vec3 refl = skyGradient(0.10 + facing * 0.55);
      vec3 body = mix(vec3(0.022, 0.078, 0.125), vec3(0.030, 0.185, 0.245), day);
      col = mix(body, refl, clamp(fres * (0.45 + facing * 0.65), 0.0, 1.0));
      col += body * smoothstep(0.55, 0.95, h0) * 0.8 * amp;
      // 海面に伸びる太陽の光
      float glint = exp(-pow((p.x - 0.22) * (3.2 - h), 2.0) * 2.6) * smoothstep(0.50, 0.98, h0);
      col += vec3(1.0, 0.82, 0.62) * glint * smoothstep(-7.0, 3.0, uSun) * (1.0 - uClouds * 0.85) * 0.42;
      // 白波：約 5 m/s から立ち始める
      float cap = smoothstep(0.92 - uWind * 0.30, 1.02 - uWind * 0.16, h0 + noise(w * 3.2) * 0.14);
      col = mix(col, haze * 0.75 + 0.14 + day * 0.12, cap * smoothstep(0.24, 0.62, uWind) * 0.72);
      col = mix(col, haze, smoothstep(5.0, 13.0, dist) * 0.82);
    }

    // 霧と雪煙は、水平線から包む
    float veil = clamp(uFog + uSnow * 0.35 + uRain * 0.22, 0.0, 1.0);
    col = mix(col, haze * 0.96, veil * exp(-abs(y) * mix(5.0, 1.7, uFog)) * 0.92);

    // 雨：風で斜めに流れる細い筋
    if (uRain > 0.01) {
      for (int i = 0; i < 2; i++) {
        float k = float(i);
        vec2 q = vec2(p.x + p.y * (0.06 + uWind * 0.35), p.y) * vec2(26.0 + k * 15.0, 2.2 + k);
        q.y += uTime * (3.4 + k) + hash(vec2(floor(q.x), k)) * 9.0;
        float drop = step(1.0 - uRain * 0.55, hash(floor(q) + k * 17.0));
        vec2 f = fract(q);
        col += drop * smoothstep(0.5, 0.0, abs(f.x - 0.5) * 2.6) * f.y * (1.0 - f.y) * 4.0 * (0.05 + 0.07 * day);
      }
    }
    // 雪：奥行きの違う 3 層
    if (uSnow > 0.01) {
      for (int i = 0; i < 3; i++) {
        float k = float(i);
        vec2 q = p * (7.0 + k * 5.0);
        q += vec2(-uTime * (0.15 + uWind * 2.0) + sin(uTime * 0.5 + q.y) * 0.25, uTime * (0.55 + k * 0.15));
        vec2 id = floor(q);
        vec2 f = fract(q) - 0.5 - (vec2(hash(id), hash(id + 5.0)) - 0.5) * 0.55;
        col += smoothstep(0.17, 0.02, length(f)) * step(1.0 - 0.2 - uSnow * 0.55, hash(id + k * 11.0)) * (0.34 - k * 0.07);
      }
    }

    // 天気が届くまでは、何も描かれていない水の色
    col = mix(vec3(0.030, 0.075, 0.115) * (1.1 - p.y * 0.3), col, uReady);

    // 潜るほど、水を通した青い光になる。真っ黒にはしない
    float lum = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(col, vec3(0.40, 0.86, 1.16) * lum, uDepth * 0.52);
    col *= mix(1.0, 0.80, uDepth);
    // 文字を重ねるときは暗くする。夜の海はもともと暗いので、控えめに
    col *= mix(1.0, mix(0.62, 0.26, day), uDim);

    // 深呼吸：吸うと暗く沈み、吐くと青く満ちる
    col *= 1.0 - uCharge * 0.75;
    col += vec3(0.10, 0.36, 0.60) * uFlash * (0.65 - r2 * 0.4);

    // ガラス：縁はなめらかに海へ溶け、ふちにだけ細い光が残る
    float edge = sqrt(r2);
    col *= 1.0 - smoothstep(0.62, 1.0, edge) * 0.72;
    col += vec3(0.30, 0.58, 0.78) * pow(edge, 14.0) * (0.22 + 0.20 * max(n.y, 0.0)) * (1.0 - uDim * 0.4);
    vec2 hl = (n - vec2(-0.40, 0.64)) * mat2(0.82, 0.57, -0.57, 0.82);
    col += vec3(0.75, 0.90, 1.0) * exp(-dot(hl * vec2(5.0, 13.0), hl * vec2(5.0, 13.0))) * 0.16 * (1.0 - uDim * 0.6);

    gl_FragColor = vec4(col, 1.0 - smoothstep(0.975, 1.0, edge));
  }
`

const RADIUS = 1.2

export function SeaWindow({
  progress = 0, windSpeed = 0, clouds = 0, rainAmount = 0, snowAmount = 0, fog = 0, sunAltitude = 0, seaReady = false,
  windowDim = false, windowSlotRef, resonancePulse = 0, isCharging = false,
  onChargeStart, onChargeStop, onChargeCancel, isTuning = false,
}: DeepSeaCanvasProps) {
  const groupRef = useRef<THREE.Group>(null)
  const materialRef = useRef<THREE.ShaderMaterial>(null)
  const prevPulse = useRef(resonancePulse)
  const flash = useRef(0)
  const charge = useRef(0)
  const placed = useRef(false)
  const { viewport, size } = useThree()

  const shaderArgs = useMemo(() => ({
    uniforms: Object.fromEntries(
      ['uTime', 'uWind', 'uRain', 'uSnow', 'uClouds', 'uFog', 'uSun', 'uReady', 'uDepth', 'uDim', 'uCharge', 'uFlash']
        .map((name) => [name, { value: 0 }]),
    ) as Record<string, { value: number }>,
    vertexShader,
    fragmentShader,
    transparent: true,
  }), [])

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.1)
    const u = materialRef.current?.uniforms
    const group = groupRef.current
    if (!u || !group) return

    if (resonancePulse > prevPulse.current) {
      flash.current = 1
      prevPulse.current = resonancePulse
    }
    flash.current = THREE.MathUtils.lerp(flash.current, 0, delta * 0.8)
    charge.current = THREE.MathUtils.lerp(charge.current, isCharging ? 1 : 0, delta * (isCharging ? 1.5 : 4))

    const ease = (name: string, target: number, speed: number) => {
      u[name].value = THREE.MathUtils.lerp(u[name].value, target, Math.min(1, delta * speed))
    }
    u.uTime.value = state.clock.elapsedTime
    // まだ何も映っていないうちは、天気をその場で合わせてから映し始める
    const speed = u.uReady.value < 0.02 ? 1000 : 1.2
    ease('uWind', THREE.MathUtils.clamp(windSpeed / 18, 0, 1), speed)
    ease('uRain', THREE.MathUtils.clamp(Math.log1p(rainAmount) / Math.log1p(10), 0, 1), speed)
    ease('uSnow', THREE.MathUtils.clamp(Math.log1p(snowAmount * 4) / Math.log1p(8), 0, 1), speed)
    ease('uClouds', clouds / 100, speed)
    ease('uFog', fog, speed)
    ease('uSun', sunAltitude, speed)
    ease('uReady', seaReady && !isTuning ? 1 : 0, 2.2)
    ease('uDepth', progress, 1)
    ease('uDim', windowDim ? 1 : 0, 1.6)
    u.uCharge.value = charge.current
    u.uFlash.value = flash.current

    // 入口の画面では文字の間に空けた場所へ置き、潜ると中央へ大きく近づいてくる
    const slot = windowSlotRef?.current?.getBoundingClientRect()
    let x = 0
    let y = 0
    let scale = (viewport.aspect < 1 ? 0.7 : 1) * (1 - progress * 0.12)
    if (slot && slot.width > 0) {
      const unit = viewport.height / size.height
      x = (slot.left + slot.width / 2 - size.width / 2) * unit
      y = (size.height / 2 - (slot.top + slot.height / 2)) * unit
      scale = (Math.min(slot.width, slot.height) / 2) * unit / RADIUS * 0.96
    }
    scale *= 1 - charge.current * 0.08 + flash.current * 0.05 + Math.sin(state.clock.elapsedTime * 0.5) * 0.006
    const k = placed.current ? Math.min(1, delta * 2.2) : 1
    placed.current = true
    group.position.x = THREE.MathUtils.lerp(group.position.x, x, k)
    group.position.y = THREE.MathUtils.lerp(group.position.y, y, k)
    group.scale.setScalar(THREE.MathUtils.lerp(group.scale.x, scale, k))
  })

  return (
    <group
      ref={groupRef}
      onPointerDown={(e) => { e.stopPropagation(); onChargeStart?.() }}
      onPointerUp={(e) => { e.stopPropagation(); onChargeStop?.() }}
      onPointerOut={(e) => { e.stopPropagation(); (onChargeCancel ?? onChargeStop)?.() }}
    >
      <mesh>
        <sphereGeometry args={[RADIUS, 96, 96]} />
        <shaderMaterial ref={materialRef} args={[shaderArgs]} />
      </mesh>
    </group>
  )
}
