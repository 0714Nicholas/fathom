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
  uniform float uUnder;   // 潜る・浮上する瞬間に、水の中を見せる割合
  uniform float uWater;   // 水面の高さ。0 で水平線、1 で視界の上まで沈んだところ
  uniform float uAbyss;   // 水の中が深みへ暗くなっていく割合
  uniform float uCover;   // 窓が画面いっぱいに近づいている割合
  uniform vec2 uWindDir;  // 風が吹いていく向き（x：右、y：奥）
  uniform float uWarm;    // 暖かい海ほど 1（海の色が碧くなる）
  uniform float uMoonAlt; // 月の高度（度）
  uniform float uMoonIllum; // 月の光っている割合 0..1
  uniform float uMoonSide;  // 光っている側（1：右、-1：左）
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
    // うねりの峰は風に直角に並び、風下へ進む
    vec2 dir = length(uWindDir) > 0.01 ? normalize(uWindDir) : vec2(0.0, 1.0);
    float swell = sin(dot(p, dir) * 0.9 - t * 1.3 + noise(p * 0.35) * 3.0) * 0.5 + 0.5;
    float chop = 1.0 - abs(noise(p * vec2(1.1, 2.0) - dir * t * 1.2) * 2.0 - 1.0);
    float fine = 1.0 - abs(noise(p * vec2(2.7, 4.6) - dir * t * 1.6) * 2.0 - 1.0);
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
      // 雲は風下へ流れる（奥へ吹く風なら、地平線へ向かって）
      vec2 cp = vec2(p.x, 1.0) / (y + 0.16) * 0.62 + uWindDir * uTime * (0.004 + uWind * 0.020);
      float cover = smoothstep(0.78 - uClouds * 0.62, 1.02 - uClouds * 0.50, fbm(cp * 1.5) + 0.12);
      vec3 cloudCol = mix(skyGradient(0.05) * 1.10 + 0.015, skyGradient(0.6) * 0.95, fbm(cp * 2.3 + 7.0));
      // 夕暮れの雲は、下側が夕日の色に染まる
      float dusk = smoothstep(-14.0, -3.0, uSun) * (1.0 - smoothstep(2.0, 14.0, uSun));
      cloudCol = mix(cloudCol, cloudCol * vec3(1.25, 0.95, 0.85) + vec3(0.06, 0.02, 0.0), dusk * 0.6 * (1.0 - uClouds * 0.5));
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
      // 月：本物の高さと満ち欠け。雲があれば隠れる
      float moonUp = smoothstep(-2.0, 3.0, uMoonAlt);
      if (moonUp > 0.0) {
        vec2 mc = vec2(-0.24, clamp(uMoonAlt / 46.0, -0.04, 0.62));
        vec2 dv = vec2(p.x, y) - mc;
        float rr = 0.034;
        float dm = length(dv);
        float disc = smoothstep(rr, rr * 0.88, dm);
        float yn = clamp(dv.y / rr, -1.0, 1.0);
        float lit = smoothstep(-0.10, 0.10, dv.x / rr * uMoonSide - (1.0 - 2.0 * uMoonIllum) * sqrt(1.0 - yn * yn));
        float dark = 1.0 - smoothstep(-2.0, 12.0, uSun) * 0.75;
        col = mix(col, vec3(0.93, 0.93, 0.87) * (0.10 + 0.90 * lit), disc * moonUp * dark);
        col += vec3(0.62, 0.72, 0.82) * exp(-dm * 13.0) * 0.14 * uMoonIllum * moonUp * dark;
      }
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
      // 海の色：暖かい海ほど碧く、冷たい海ほど鈍い青灰色
      vec3 body = mix(mix(vec3(0.022, 0.072, 0.118), vec3(0.018, 0.098, 0.112), uWarm), mix(vec3(0.030, 0.150, 0.215), vec3(0.020, 0.245, 0.255), uWarm), day);
      col = mix(body, refl, clamp(fres * (0.45 + facing * 0.65), 0.0, 1.0));
      col += body * smoothstep(0.55, 0.95, h0) * 0.8 * amp;
      // 海面に伸びる太陽の光
      float glint = exp(-pow((p.x - 0.22) * (3.2 - h), 2.0) * 2.6) * smoothstep(0.50, 0.98, h0);
      col += vec3(1.0, 0.82, 0.62) * glint * smoothstep(-7.0, 3.0, uSun) * (1.0 - uClouds * 0.85) * 0.42;
      // 夜は、月の光が海面に道を作る
      float mglint = exp(-pow((p.x + 0.24) * (3.2 - h), 2.0) * 2.6) * smoothstep(0.50, 0.98, h0);
      col += vec3(0.78, 0.84, 0.92) * mglint * smoothstep(-2.0, 3.0, uMoonAlt) * uMoonIllum * (1.0 - uClouds * 0.85) * (1.0 - day) * 0.32;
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
        vec2 q = vec2(p.x - p.y * uWindDir.x * (0.06 + uWind * 0.40), p.y) * vec2(26.0 + k * 15.0, 2.2 + k);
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
        q += vec2(-uTime * (0.15 + uWind * 2.0) * uWindDir.x + sin(uTime * 0.5 + q.y) * 0.25, uTime * (0.55 + k * 0.15));
        vec2 id = floor(q);
        vec2 f = fract(q) - 0.5 - (vec2(hash(id), hash(id + 5.0)) - 0.5) * 0.55;
        col += smoothstep(0.17, 0.02, length(f)) * step(1.0 - 0.2 - uSnow * 0.55, hash(id + k * 11.0)) * (0.34 - k * 0.07);
      }
    }

    // 天気が届くまでは、霧のなかの静かな海。届いたら、ゆっくり晴れていく
    vec3 mist = mix(vec3(0.045, 0.095, 0.135), vec3(0.11, 0.19, 0.25), smoothstep(-0.9, 0.7, p.y));
    mist += (fbm(p * 2.2 + vec2(uTime * 0.03, 0.0)) - 0.5) * 0.05;
    mist = mix(mist, mist * 0.82, smoothstep(0.0, -0.25, p.y - horizon) * 0.6);
    col = mix(mist, col, uReady);

    // 潜る瞬間・浮上する瞬間：水面を境に、上はいまの空と海、下は水の中。
    // 水の中は球のゆがみをかけない座標で描く（水面の線がまっすぐ横切るように）
    if (uUnder > 0.001) {
      vec2 q = n * 0.85;
      float yw = mix(horizon, 0.75, uWater) + uAbyss * 0.8 + sin(q.x * 6.0 + uTime * 1.6) * (0.005 + uWind * 0.012);
      vec3 deep = vec3(0.006, 0.026, 0.045);
      vec3 shallow = mix(vec3(0.08, 0.22, 0.29), vec3(0.20, 0.48, 0.56), day) * (1.0 - uClouds * 0.30);
      float g = smoothstep(-1.1, 1.3, q.y);
      vec3 uw = mix(deep, shallow, g * g);
      // 水面から差し込む光の筋。曇りや夜は弱い
      float shaft = pow(noise(vec2(q.x * 4.0 + q.y * 0.9 + uTime * 0.05, uTime * 0.12)), 4.0) * smoothstep(-0.8, 0.9, q.y);
      uw += vec3(0.45, 0.75, 0.85) * shaft * 0.95 * (0.25 + 0.75 * day) * (1.0 - uClouds * 0.45);
      // 水面のすぐ下は、空の色を映して明るい
      float ceiling = exp(-max(yw - q.y, 0.0) * 3.2);
      float ripple = pow(noise(q * vec2(6.0, 3.0) + vec2(uTime * 0.35, uTime * 0.2)), 2.0);
      uw += (skyGradient(0.3) * 0.45 + vec3(0.25, 0.42, 0.48) * ripple * 0.6) * ceiling;
      // 沈んでいく自分の横を、光を含んだ泡が揺れながら昇っていく（手前と奥の 2 層）
      for (int i = 0; i < 2; i++) {
        float k = float(i);
        vec2 bq = q * (8.0 + k * 7.0);
        bq.y -= uTime * (1.5 + k * 1.0);
        vec2 bid = floor(bq);
        float h = hash(bid + k * 13.0);
        vec2 off = (vec2(hash(bid + 1.7), hash(bid + 3.1)) - 0.5) * 0.5;
        off.x += sin(uTime * 2.2 + h * 6.28) * 0.10;
        vec2 bf = fract(bq) - 0.5 - off;
        float size = mix(0.05, 0.13, hash(bid + 5.3));
        float body = smoothstep(size, size * 0.15, length(bf));
        float glint = smoothstep(size * 0.42, 0.0, length(bf - vec2(-0.32, 0.32) * size));
        float on = step(0.76, h) * (1.0 - uAbyss) * (1.0 - k * 0.35);
        uw += (vec3(0.55, 0.78, 0.88) * body * 0.20 + vec3(0.92, 0.98, 1.0) * glint * 0.40) * on;
      }
      uw = mix(uw, deep * 0.55, uAbyss);
      vec3 split = mix(col, uw, smoothstep(yw + 0.005, yw - 0.005, q.y));
      // 水面の線
      split += vec3(0.70, 0.85, 0.95) * exp(-abs(q.y - yw) * 160.0) * 0.32 * (1.0 - uAbyss);
      col = mix(col, split, uUnder);
    }

    // 潜るほど、水を通した青い光になる。真っ黒にはしない
    float lum = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(col, vec3(0.40, 0.86, 1.16) * lum, uDepth * 0.52);
    col *= mix(1.0, 0.80, uDepth);
    // 文字を重ねるときは暗くする。夜の海はもともと暗いので、控えめに
    col *= mix(1.0, mix(0.62, 0.26, day), uDim * (1.0 - uCover));

    // 深呼吸：吸うと暗く沈み、吐くと青く満ちる
    col *= 1.0 - uCharge * 0.75;
    col += vec3(0.10, 0.36, 0.60) * uFlash * (0.65 - r2 * 0.4);

    // ガラス：縁はなめらかに海へ溶け、ふちにだけ細い光が残る
    float edge = sqrt(r2);
    col *= 1.0 - smoothstep(0.62, 1.0, edge) * 0.72 * (1.0 - uCover * 0.6);
    col += vec3(0.30, 0.58, 0.78) * pow(edge, 14.0) * (0.22 + 0.20 * max(n.y, 0.0)) * (1.0 - uDim * 0.4) * (1.0 - uCover);
    vec2 hl = (n - vec2(-0.40, 0.64)) * mat2(0.82, 0.57, -0.57, 0.82);
    col += vec3(0.75, 0.90, 1.0) * exp(-dot(hl * vec2(5.0, 13.0), hl * vec2(5.0, 13.0))) * 0.16 * (1.0 - uDim * 0.6) * (1.0 - uCover);

    gl_FragColor = vec4(col, 1.0 - smoothstep(0.975, 1.0, edge));
  }
`

const RADIUS = 1.2
// 潜る瞬間と浮上する瞬間の長さ（秒）。水面を抜ける時刻に、FathomApp が水の音を合わせて鳴らす
export const DIVE_MOMENT_SECONDS = 7.5
export const SURFACE_MOMENT_SECONDS = 6.5
const sm = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b)
const clamp01 = (x: number) => Math.max(0, Math.min(1, x))

export function SeaWindow({
  progress = 0, windSpeed = 0, clouds = 0, rainAmount = 0, snowAmount = 0, fog = 0, sunAltitude = 0, seaReady = false,
  windowDim = false, windowSlotRef, resonancePulse = 0, isCharging = false,
  onChargeStart, onChargeStop, onChargeCancel, isTuning = false, divePulse = 0, surfacePulse = 0,
  windDeg = 0, temp = 15, moonAltitude = -90, moonIllumination = 0, moonSide = 1,
}: DeepSeaCanvasProps) {
  const groupRef = useRef<THREE.Group>(null)
  const materialRef = useRef<THREE.ShaderMaterial>(null)
  const prevPulse = useRef(resonancePulse)
  const flash = useRef(0)
  const charge = useRef(0)
  const placed = useRef(false)
  const base = useRef({ x: 0, y: 0, scale: 1 })
  const seen = useRef({ dive: divePulse, surface: surfacePulse })
  const moment = useRef<{ kind: 'dive' | 'surface', start: number } | null>(null)
  const { viewport, size } = useThree()

  const shaderArgs = useMemo(() => ({
    uniforms: {
      ...Object.fromEntries(
        ['uTime', 'uWind', 'uRain', 'uSnow', 'uClouds', 'uFog', 'uSun', 'uReady', 'uDepth', 'uDim', 'uCharge', 'uFlash', 'uUnder', 'uWater', 'uAbyss', 'uCover', 'uWarm', 'uMoonAlt', 'uMoonIllum', 'uMoonSide']
          .map((name) => [name, { value: 0 }]),
      ) as Record<string, { value: number }>,
      uWindDir: { value: new THREE.Vector2(0, 1) },
    },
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
    ease('uWarm', THREE.MathUtils.smoothstep(temp, 8, 26), speed)
    ease('uMoonAlt', moonAltitude, speed)
    ease('uMoonIllum', moonIllumination, speed)
    u.uMoonSide.value = moonSide
    // 風は「吹いてくる向き」なので、吹いていく向きは反対。見ている向きは北、右が東
    const to = (windDeg + 180) * Math.PI / 180
    const dir = (u.uWindDir as unknown as { value: THREE.Vector2 }).value
    dir.lerp(new THREE.Vector2(Math.sin(to), Math.cos(to)), Math.min(1, delta * (speed > 100 ? 1000 : 0.8)))
    ease('uReady', seaReady && !isTuning ? 1 : 0, 1.3)
    ease('uDepth', progress, 1)
    ease('uDim', windowDim ? 1 : 0, 1.6)
    u.uCharge.value = charge.current
    u.uFlash.value = flash.current

    // 潜る瞬間：窓が画面いっぱいに近づき、水面を抜けて水の中へ。深みで暗くなり、そこから小さな窓がまた現れる。
    // 浮上する瞬間はその逆
    const t = state.clock.elapsedTime
    if (divePulse !== seen.current.dive) { seen.current.dive = divePulse; moment.current = { kind: 'dive', start: t } }
    if (surfacePulse !== seen.current.surface) { seen.current.surface = surfacePulse; moment.current = { kind: 'surface', start: t } }
    let cover = 0
    let under = 0
    let water = 0
    let abyss = 0
    const m = moment.current
    if (m?.kind === 'dive') {
      const d = clamp01((t - m.start) / DIVE_MOMENT_SECONDS)
      cover = sm(d, 0.02, 0.28) * (1 - sm(d, 0.52, 0.80))
      under = sm(d, 0.16, 0.26) * (1 - sm(d, 0.56, 0.76))
      water = sm(d, 0.18, 0.50)
      abyss = sm(d, 0.44, 0.60)
      if (d >= 1) moment.current = null
    } else if (m?.kind === 'surface') {
      const r = clamp01((t - m.start) / SURFACE_MOMENT_SECONDS)
      cover = sm(r, 0.0, 0.25) * (1 - sm(r, 0.70, 0.98))
      under = sm(r, 0.0, 0.10) * (1 - sm(r, 0.60, 0.72))
      water = 1 - sm(r, 0.28, 0.58)
      abyss = 1 - sm(r, 0.08, 0.30)
      if (r >= 1) moment.current = null
    }
    u.uCover.value = cover
    u.uUnder.value = under
    u.uWater.value = water
    u.uAbyss.value = abyss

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
    const b = base.current
    b.x = THREE.MathUtils.lerp(b.x, x, k)
    b.y = THREE.MathUtils.lerp(b.y, y, k)
    b.scale = THREE.MathUtils.lerp(b.scale, scale, k)
    // 画面の四隅まで覆う大きさ。カメラより手前に出ないよう上限を置く
    const coverScale = Math.min(3.9, Math.hypot(viewport.width, viewport.height) / 2) / RADIUS
    group.position.x = THREE.MathUtils.lerp(b.x, 0, cover)
    group.position.y = THREE.MathUtils.lerp(b.y, 0, cover)
    group.scale.setScalar(THREE.MathUtils.lerp(b.scale, coverScale, cover))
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
