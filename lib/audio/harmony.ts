// 海ごとの和音。海には主音と音階（旋法）があり、25 分の潜航のあいだに和音がゆっくり移っていく。
// 同じ海・同じ潜航の時刻なら、誰が聞いても同じ和音の流れになる（みんなで同じ海にいる、を音でも）

const MODES = {
  // 寒く、厳しい海
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  // 開けた、明るい海
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  ionian: [0, 2, 4, 5, 7, 9, 11],
} as const

export type ModeName = keyof typeof MODES

// 海の性格に合わせた旋法。載っていない海は名前から決める
const SEA_MODES: Record<string, ModeName> = {
  Svalbard: 'aeolian', Nuuk: 'dorian', Utqiagvik: 'aeolian', Galapagos: 'mixolydian', Rodrigues: 'lydian',
  'Tristan da Cunha': 'lydian', 'Easter Island': 'mixolydian', Pitcairn: 'lydian', 'Faroe Islands': 'dorian', Azores: 'ionian',
  Ushuaia: 'dorian', 'Lord Howe Island': 'ionian', Stanley: 'dorian', Grytviken: 'aeolian',
  Petropavlovsk: 'aeolian', 'El Nido': 'ionian', Churchill: 'aeolian', Vardo: 'aeolian', Socotra: 'mixolydian',
  Ogasawara: 'lydian', Nemuro: 'dorian', Yonaguni: 'mixolydian',
  'Cape of Good Hope': 'mixolydian', 'Cook Islands': 'lydian', "St. John's": 'aeolian',
}

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

// 決まった種から同じ乱数列を出す
function random(seed: number) {
  let s = seed || 1
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5
    return ((s >>> 0) % 100000) / 100000
  }
}

export type SeaKey = { mode: ModeName, scale: readonly number[], tonicMidi: number }

export function seaKey(seaName: string): SeaKey {
  const modeNames = Object.keys(MODES) as ModeName[]
  const mode = SEA_MODES[seaName] ?? modeNames[hash(seaName) % modeNames.length]
  // 主音は G2〜D3（MIDI 43〜50）のどれか。海ごとに決まっている
  const tonicMidi = 43 + (hash(seaName + ':tonic') % 8)
  return { mode, scale: MODES[mode], tonicMidi }
}

export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12)

// 音階の何番目かから、MIDI の高さを出す（オクターブをまたいでもよい）
function degreeToMidi(key: SeaKey, degree: number): number {
  const n = key.scale.length
  const octave = Math.floor(degree / n)
  return key.tonicMidi + octave * 12 + key.scale[((degree % n) + n) % n]
}

// 根音と 5 度が増減 5 度になる和音（不安定に聞こえる）は使わない
function isStable(key: SeaKey, root: number): boolean {
  const fifth = degreeToMidi(key, root + 4) - degreeToMidi(key, root)
  return fifth === 7
}

// 次の和音へは、近い和音ほど選ばれやすい（I → IV、V、vi など）
const STEPS = [3, 4, 5, 2, 1, 6]
const STEP_WEIGHTS = [5, 4, 3, 2, 1.5, 1]

export type Chord = { rootDegree: number, midis: number[] }

/**
 * 和音の流れ。最初は主和音で、おおよそ 90〜150 秒ごとに次へ移る。
 * seed（海の名前と潜航の時刻）が同じなら、同じ流れになる。
 */
export function chordAt(key: SeaKey, seed: string, elapsedSec: number): { chord: Chord, index: number } {
  const rnd = random(hash(seed))
  let t = 0
  let index = 0
  let root = 0
  let voices = voice(key, 0, null)
  const target = Math.max(0, elapsedSec)
  // 長い潜航（90 分）でも数十回で済む
  for (;;) {
    const length = 90 + rnd() * 60
    if (t + length > target || index > 200) break
    t += length
    index += 1
    root = nextRoot(key, root, rnd)
    voices = voice(key, root, voices)
  }
  return { chord: { rootDegree: root, midis: voices }, index }
}

function nextRoot(key: SeaKey, current: number, rnd: () => number): number {
  for (let tries = 0; tries < 12; tries++) {
    const total = STEP_WEIGHTS.reduce((a, b) => a + b, 0)
    let r = rnd() * total
    let step = STEPS[0]
    for (let i = 0; i < STEPS.length; i++) {
      r -= STEP_WEIGHTS[i]
      if (r <= 0) { step = STEPS[i]; break }
    }
    const next = (current + step) % key.scale.length
    if (next !== current && isStable(key, next)) return next
  }
  return 0
}

// 4 声の和音：低い根音、その上に 5 度・3 度・7 度（または 9 度）。前の和音からなるべく動かない
function voice(key: SeaKey, root: number, previous: number[] | null): number[] {
  const bass = degreeToMidi(key, root)
  const tones = [root + 4, root + 2, root + 6, root + 8].map((d) => degreeToMidi(key, d))
  const upper: number[] = []
  const ranges: [number, number][] = [[bass + 5, bass + 14], [bass + 9, bass + 19], [bass + 13, bass + 24]]
  for (let i = 0; i < 3; i++) {
    const [lo, hi] = ranges[i]
    const candidates: number[] = []
    for (const t of tones) for (let o = -24; o <= 36; o += 12) if (t + o >= lo && t + o <= hi) candidates.push(t + o)
    const prev = previous?.[i + 1]
    candidates.sort((a, b) => (prev == null ? a - b : Math.abs(a - prev) - Math.abs(b - prev)))
    const pick = candidates.find((c) => !upper.includes(c)) ?? candidates[0] ?? bass + 12
    upper.push(pick)
  }
  return [bass, ...upper.sort((a, b) => a - b)]
}
