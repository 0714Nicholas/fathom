-- Fathom: 潜航ログに「まず10分」を加える
-- Supabase ダッシュボードの SQL Editor に貼り付けて実行する（何度実行しても壊れない）
-- 実行するまでのあいだ、まず10分の記録は「meditate」として残る（/api/dive-log の受け皿）

alter table public.dive_logs drop constraint if exists dive_logs_mode_check;
alter table public.dive_logs add constraint dive_logs_mode_check
  check (mode in ('scheduled', 'first', 'meditate', 'focus', 'sleep'));
