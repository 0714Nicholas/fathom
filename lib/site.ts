import { PORTS } from '@/lib/scene/ports'
import { NIGHTLY_HOUR_JST } from '@/lib/schedule/diveSchedule'

// 独自ドメインに移したら Vercel の環境変数 NEXT_PUBLIC_SITE_URL を設定する
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://minasoko.vercel.app').replace(/\/$/, '')

// サービス名は Minasoko（みなそこ）。コード内の Fathom は旧名で、保存キーは既存の座標を消さないよう変えていない
export const SITE_NAME = 'Minasoko'

// 集中タイマーとだけは名乗らない。集中は「みんなで」も「ひとりで」も選べ、瞑想や仮眠は「ひとりで」潜る
export const SITE_TITLE = 'Minasoko（みなそこ）— 世界の果ての海に、みんなで25分潜る'

export const SITE_TAGLINE = '世界の果ての「いま」の天気が、深海の景色と音を変える。'

export const SITE_DESCRIPTION = `毎晩${NIGHTLY_HOUR_JST}時、世界の果て${PORTS.length}の海の「いま」へ、みんなで25分潜って集中する。ひとりで潜れば、瞑想や仮眠にも。ほかの時間も、毎時 :00 と :30 に始まる潜航にいつでも入れる。風・雨・気温で変わる深海の音はすべてブラウザで生成。登録不要。`
