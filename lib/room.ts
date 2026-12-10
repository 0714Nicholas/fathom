// 身内の部屋：招待リンクを知っている人だけが、同じ定時潜航に集まる。
// 登録も名前もチャットもない。見えるのは、同じ部屋にいる人数だけ。
// 潜る海と和音の流れは、みんなの海と同じ（同じ時刻・同じ海なら、誰でも同じ音を聞いている）

// 読み違えやすい文字（0/o、1/l/i）を抜いた 31 文字。10 文字で約 50 ビットあり、当てずっぽうでは入れない
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const ROOM_LENGTH = 10
const ROOM_PATTERN = new RegExp(`^[${ALPHABET}]{${ROOM_LENGTH}}$`)

export function createRoomId(): string {
  const bytes = new Uint8Array(ROOM_LENGTH)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('')
}

export function readRoomFromUrl(): string | null {
  if (typeof window === 'undefined') return null
  const id = new URLSearchParams(window.location.search).get('room')?.toLowerCase() ?? null
  return id && ROOM_PATTERN.test(id) ? id : null
}

// 画面を読み込み直さずに、アドレスの ?room= だけを書き換える（読み込み直しても同じ部屋に戻れるように）
export function writeRoomToUrl(id: string | null) {
  const url = new URL(window.location.href)
  if (id) url.searchParams.set('room', id)
  else url.searchParams.delete('room')
  window.history.replaceState(window.history.state, '', url)
}

export function roomInviteUrl(id: string): string {
  return `${window.location.origin}/?room=${id}`
}

// Realtime のチャンネル名。みんなの海（global）とは混ざらない
export function roomChannelId(id: string): string {
  return `room-${id}`
}
