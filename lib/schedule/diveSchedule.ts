import { PORTS, type FathomPort } from '@/lib/scene/ports'

// 定時潜航：毎時 :00 と :30 に全員で潜り始める（25 分潜航 + 5 分浮上）。
// 全員が同じ時計から計算するので、同期のためのサーバーは要らない。
export const SCHEDULED_DIVE_MS = 25 * 60 * 1000
export const SCHEDULED_BREAK_MS = 5 * 60 * 1000
const SLOT_MS = SCHEDULED_DIVE_MS + SCHEDULED_BREAK_MS
const HOUR_MS = 60 * 60 * 1000

export type SchedulePhase = 'diving' | 'surfacing'

export type ScheduleState = {
  phase: SchedulePhase
  /** 今のフェーズに入ってからの経過 ms */
  elapsedInPhase: number
  /** 今のフェーズが終わるまでの ms */
  remainingInPhase: number
  /** 潜航中ならその潜航の開始時刻、浮上中なら次の潜航の開始時刻 */
  diveStartsAt: number
  /** diveStartsAt の潜航で潜る海（1 時間ごとに全員共通） */
  port: FathomPort
}

// 1 時間ごとに海を変える。7 は 25 と互いに素なので、25 時間で全部の海を一巡する
export function portForTime(ms: number): FathomPort {
  const hour = Math.floor(ms / HOUR_MS)
  const index = ((hour * 7) % PORTS.length + PORTS.length) % PORTS.length
  return PORTS[index]
}

export function getScheduleState(now: number = Date.now()): ScheduleState {
  const slotStart = Math.floor(now / SLOT_MS) * SLOT_MS
  const t = now - slotStart

  if (t < SCHEDULED_DIVE_MS) {
    return {
      phase: 'diving',
      elapsedInPhase: t,
      remainingInPhase: SCHEDULED_DIVE_MS - t,
      diveStartsAt: slotStart,
      port: portForTime(slotStart),
    }
  }

  const nextDive = slotStart + SLOT_MS
  return {
    phase: 'surfacing',
    elapsedInPhase: t - SCHEDULED_DIVE_MS,
    remainingInPhase: SLOT_MS - t,
    diveStartsAt: nextDive,
    port: portForTime(nextDive),
  }
}

// みんなの潜航：毎晩 1 回だけを「みんなで集まる時刻」にする。
// 1 日 48 回のどこに来てもよいと、人が少ないうちは誰とも重ならないため。
// 同じ時刻でも日ごとに海が変わる（24 時間で 18 ずつ進み、25 と互いに素なので 25 夜で一巡する）
// 時刻を変えるときは、この数字（日本時間、9〜23）だけを変える
export const NIGHTLY_HOUR_JST = 22
const NIGHTLY_START_UTC_MS = (NIGHTLY_HOUR_JST - 9) * HOUR_MS
const DAY_MS = 24 * HOUR_MS

export type NightlyDive = {
  /** before = まだ先、gathering = 開始 5 分前から水面で集合、diving = 潜航中 */
  phase: 'before' | 'gathering' | 'diving'
  startsAt: number
  port: FathomPort
}

export function isNightlyDive(diveStartsAt: number): boolean {
  return diveStartsAt % DAY_MS === NIGHTLY_START_UTC_MS
}

export function getNightlyDive(now: number = Date.now()): NightlyDive {
  const today = Math.floor(now / DAY_MS) * DAY_MS + NIGHTLY_START_UTC_MS
  const startsAt = now < today + SCHEDULED_DIVE_MS ? today : today + DAY_MS
  const phase = now >= startsAt ? 'diving' : startsAt - now <= SCHEDULED_BREAK_MS ? 'gathering' : 'before'
  return { phase, startsAt, port: portForTime(startsAt) }
}

export function formatClockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
}
