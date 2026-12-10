-- Fathom: crystal_karma（座標ごとの潜行時間）を、公開キーから直接読み書きさせない
-- Supabase ダッシュボードの SQL Editor に貼り付けて実行する（何度実行しても壊れないように書いてある）
--
-- これまで：公開キー（anon）で crystal_karma を条件なしに select できたため、
--           全員の座標（＝復帰の鍵）を一度に読み出せた。
-- これから：座標を 1 つ渡した人に、その 1 行だけを返す関数を通してのみ読み書きする。
--
-- 順番：アプリ（関数が無いときは今までどおり表を直接読む作り）を先にデプロイしてから、この SQL を実行する。

-- ---------------------------------------------------------------------------
-- 0. 関数が使う列をそろえる（すでにあれば何もしない）
-- ---------------------------------------------------------------------------
alter table public.crystal_karma add column if not exists updated_at timestamptz default now();

-- ---------------------------------------------------------------------------
-- 1. 座標の形を確かめる（3 語、または 3 語 + 3 桁）
-- ---------------------------------------------------------------------------
create or replace function public.is_fathom_seed(p_seed text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_seed is not null
    and char_length(p_seed) between 5 and 64
    and p_seed ~ '^[a-z]+-[a-z]+-[a-z]+(-[0-9]{3})?$';
$$;

-- ---------------------------------------------------------------------------
-- 2. 読む：その座標の 1 行だけを返す。無ければ 0 行
-- ---------------------------------------------------------------------------
create or replace function public.get_karma(p_seed text)
returns table (total_age_ms bigint, total_releases bigint)
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(k.total_age_ms, 0)::bigint, coalesce(k.total_releases, 0)::bigint
  from public.crystal_karma k
  where public.is_fathom_seed(p_seed) and k.seed = p_seed
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- 3. 作る：初めての座標なら 0 の行を作る。あれば何もしない
-- ---------------------------------------------------------------------------
create or replace function public.ensure_karma(p_seed text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_fathom_seed(p_seed) then
    raise exception 'invalid seed';
  end if;
  if not exists (select 1 from public.crystal_karma where seed = p_seed) then
    insert into public.crystal_karma (seed, total_age_ms, total_releases)
    values (p_seed, 0, 0);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. 書く：累計を保存する。null の項目は変えない
--    増やし方の上限（減らさない・一度に 2 分 / 5 回まで）は、既存の guard_crystal_karma トリガーが見る
-- ---------------------------------------------------------------------------
create or replace function public.save_karma(
  p_seed text,
  p_total_age_ms bigint default null,
  p_total_releases bigint default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_fathom_seed(p_seed) then
    raise exception 'invalid seed';
  end if;
  update public.crystal_karma
  set total_age_ms   = coalesce(p_total_age_ms, total_age_ms),
      total_releases = coalesce(p_total_releases, total_releases),
      updated_at     = now()
  where seed = p_seed;
end;
$$;

revoke all on function public.is_fathom_seed(text) from public;
revoke all on function public.get_karma(text) from public;
revoke all on function public.ensure_karma(text) from public;
revoke all on function public.save_karma(text, bigint, bigint) from public;
grant execute on function public.is_fathom_seed(text) to anon, authenticated;
grant execute on function public.get_karma(text) to anon, authenticated;
grant execute on function public.ensure_karma(text) to anon, authenticated;
grant execute on function public.save_karma(text, bigint, bigint) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. 表を直接触れなくする
-- ---------------------------------------------------------------------------
alter table public.crystal_karma enable row level security;
drop policy if exists "Allow anonymous read karma" on public.crystal_karma;
drop policy if exists "Allow anonymous update karma" on public.crystal_karma;
drop policy if exists "Allow anonymous insert karma" on public.crystal_karma;
revoke all on table public.crystal_karma from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. 確認用（実行して結果を見るだけ）
--    1 行目：決まりが 0 件になっていること
--    2 行目：anon の権限が 0 件になっていること
-- ---------------------------------------------------------------------------
-- select count(*) from pg_policies where schemaname = 'public' and tablename = 'crystal_karma';
-- select count(*) from information_schema.role_table_grants where table_schema = 'public' and table_name = 'crystal_karma' and grantee = 'anon';
