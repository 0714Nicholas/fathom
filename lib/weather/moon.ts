// その海の空の月：高さと、どれだけ欠けているか。
// 計算は一般的な低精度の天文計算（誤差は 1 度ほど。窓に描くには十分）

const RAD = Math.PI / 180
const DAY_MS = 86_400_000
const J1970 = 2440588
const J2000 = 2451545
const OBLIQUITY = RAD * 23.4397

const toDays = (ms: number) => ms / DAY_MS - 0.5 + J1970 - J2000
const rightAscension = (l: number, b: number) => Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l))
const declination = (l: number, b: number) => Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l))
const siderealTime = (d: number, lw: number) => RAD * (280.16 + 360.9856235 * d) - lw

function sunCoords(d: number) {
  const m = RAD * (357.5291 + 0.98560028 * d)
  const c = RAD * (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m))
  const l = m + c + RAD * 102.9372 + Math.PI
  return { dec: declination(l, 0), ra: rightAscension(l, 0) }
}

function moonCoords(d: number) {
  const l0 = RAD * (218.316 + 13.176396 * d)
  const m = RAD * (134.963 + 13.064993 * d)
  const f = RAD * (93.272 + 13.22935 * d)
  const l = l0 + RAD * 6.289 * Math.sin(m)
  const b = RAD * 5.128 * Math.sin(f)
  return { ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * Math.cos(m) }
}

export type MoonState = {
  /** 高度（度）。マイナスなら地平線の下 */
  altitude: number
  /** 光っている割合 0..1（0 が新月、1 が満月） */
  illumination: number
  /** 満ちていく途中なら true */
  waxing: boolean
}

export function moonState(ms: number, lat: number, lon: number): MoonState {
  const d = toDays(ms)
  const moon = moonCoords(d)
  const h = siderealTime(d, RAD * -lon) - moon.ra
  const phi = RAD * lat
  const altitude = Math.asin(Math.sin(phi) * Math.sin(moon.dec) + Math.cos(phi) * Math.cos(moon.dec) * Math.cos(h)) / RAD

  const sun = sunCoords(d)
  const sunDist = 149598000
  const elongation = Math.acos(Math.sin(sun.dec) * Math.sin(moon.dec) + Math.cos(sun.dec) * Math.cos(moon.dec) * Math.cos(sun.ra - moon.ra))
  const inc = Math.atan2(sunDist * Math.sin(elongation), moon.dist - sunDist * Math.cos(elongation))
  const angle = Math.atan2(
    Math.cos(sun.dec) * Math.sin(sun.ra - moon.ra),
    Math.sin(sun.dec) * Math.cos(moon.dec) - Math.cos(sun.dec) * Math.sin(moon.dec) * Math.cos(sun.ra - moon.ra),
  )
  const illumination = (1 + Math.cos(inc)) / 2
  const phase = 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / Math.PI
  return { altitude, illumination, waxing: phase < 0.5 }
}
