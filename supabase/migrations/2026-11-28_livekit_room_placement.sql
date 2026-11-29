-- ②-b(LiveKitサーバーの振り分け)段階①: データベースの準備のみ。
--
-- 目的: docs/livekit-room-placement-plan.md の4節のとおり、(1)契約を
-- 手動で特定の物理LiveKitサーバーへ固定するための列
-- (accounts.livekit_server_pin)と、(2)2人以上がほぼ同時に同じルームを
-- 開こうとした時に同じ台へ揃えるための記録(livekit_room_claims表と
-- claim_livekit_room_server・touch_livekit_room_claimの2関数)を追加する。
-- このSQLはデータベース側の準備だけを行い、まだどこからも呼ばれない
-- (app/api/livekit-token/route.ts の振り分け処理自体は段階②で差し替える)。
--
-- 適用方法: Supabase の SQL Editor から、このファイルの内容をそのまま
-- 直接実行する。
--
-- ほかのファイルとの関係:
-- - 元に戻す場合は、同じフォルダの
--   2026-11-28_livekit_room_placement_rollback.sql を実行する。
-- - 本番適用前の予行演習は、同じフォルダの
--   2026-11-28_livekit_room_placement_rehearsal.sql(このファイルと
--   元に戻すSQLの中身を1つのトランザクションの中でそのまま試し、
--   最後に必ず全体を取り消す確認用SQL)を使う。

begin;

-- (1) accounts.livekit_server_pin列を追加する(null可・既定null)。
--     既存行は全部nullのまま(docs/livekit-room-placement-plan.md 4-4節の
--     訂正どおり、livekit_server_idとは役割を完全に分ける)。
alter table public.accounts
  add column if not exists livekit_server_pin text;

-- (2) prevent_privileged_column_self_write()に、livekit_server_pinの保護を
--     足す。既存の中身(profiles・accountsのほかの列の判定)は一字一句
--     そのまま残し、下の「2026-11-28追加」の2か所だけを新たに加えた。
create or replace function public.prevent_privileged_column_self_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.role() = 'service_role'
     or current_setting('is_superuser', true) = 'on'
     or auth.role() is null then
    return new;
  end if;

  if tg_table_name = 'profiles' then
    if tg_op = 'INSERT' then
      if new.role is not null or new.is_master is true then
        raise exception 'role/is_masterはこの経路からは設定できません';
      end if;
      -- account_idも本人による自己書き換えを禁止する(2026-11-15追加)。
      -- 利用者のログインセッションクライアントから他アカウントのIDに
      -- 書き換えられると、rooms/accounts等のRLSやlivekit-token・
      -- indigo-tokenの認可判定を正規に通過してしまい、他アカウントの
      -- ルーム・チャット・LiveKit通話・位置同期への侵入や、他アカウントの
      -- accounts行(招待トークン・Stripe顧客情報等)の閲覧が可能になる
      -- 欠陥が見つかったため。正規の書き込み経路(lib/accountProvisioning.ts・
      -- lib/joinAccountViaInvite.ts)はいずれもservice_role経由のため、
      -- この保護による機能への影響はない。
      if new.account_id is not null then
        raise exception 'account_idはこの経路からは設定できません';
      end if;
    elsif tg_op = 'UPDATE' then
      if new.role is distinct from old.role
         or new.is_master is distinct from old.is_master then
        raise exception 'role/is_masterはこの経路からは変更できません';
      end if;
      if new.account_id is distinct from old.account_id then
        raise exception 'account_idはこの経路からは変更できません';
      end if;
    end if;
  elsif tg_table_name = 'accounts' then
    if tg_op = 'INSERT' then
      if new.plan is distinct from 'free' then
        raise exception '新規契約はfreeプランでのみ作成できます';
      end if;
      -- 30日間無料トライアル(2026-09追加)のtrial_ends_at/trial_usedも、
      -- plan列と同じ理由でこの経路からの設定を禁止する。ここを保護しないと、
      -- ログイン済みユーザーがPostgREST経由でtrial_ends_atを自由な未来の
      -- 日付に書き換え、Cron(app/api/cron/expire-trials)によるダウン
      -- グレードを無期限に回避できてしまう。
      if new.trial_ends_at is not null or new.trial_used is true then
        raise exception 'trial_ends_at/trial_usedはこの経路からは設定できません';
      end if;
      -- stripe_customer_id/stripe_subscription_idも同じ理由でINSERT時の
      -- 設定を禁止する(2026-11-15追加、段階2)。正規のINSERT(新規アカウント
      -- 作成)はこの2列を設定しない。
      if new.stripe_customer_id is not null
         or new.stripe_subscription_id is not null then
        raise exception 'stripe_customer_id/stripe_subscription_idはこの経路からは設定できません';
      end if;
      -- 2026-11-28追加(②-b段階①): livekit_server_pinもINSERT時の設定を
      -- 禁止する。正規のINSERT(新規アカウント作成)はこの列を設定せず、
      -- 既定のnullのままにする。
      if new.livekit_server_pin is not null then
        raise exception 'livekit_server_pinはこの経路からは設定できません';
      end if;
    elsif tg_op = 'UPDATE' then
      if new.plan is distinct from old.plan then
        raise exception 'planはこの経路からは変更できません';
      end if;
      if new.trial_ends_at is distinct from old.trial_ends_at
         or new.trial_used is distinct from old.trial_used then
        raise exception 'trial_ends_at/trial_usedはこの経路からは変更できません';
      end if;
      -- stripe_customer_id/stripe_subscription_idのUPDATE時の変更を拒否する
      -- (2026-11-15追加、段階2)。正規の書き込み(app/billing/checkout/
      -- actions.ts)は段階1でservice_role化済み。
      if new.stripe_customer_id is distinct from old.stripe_customer_id
         or new.stripe_subscription_id is distinct from old.stripe_subscription_id then
        raise exception 'stripe_customer_id/stripe_subscription_idはこの経路からは変更できません';
      end if;
      -- livekit_server_idのUPDATE時の変更を拒否する(2026-11-15追加、段階2)。
      -- INSERT時は新規アカウント作成のラウンドロビン割り当て
      -- (lib/accountProvisioning.ts)が利用者のクライアントで行うため制限しない。
      if new.livekit_server_id is distinct from old.livekit_server_id then
        raise exception 'livekit_server_idはこの経路からは変更できません';
      end if;
      -- 2026-11-28追加(②-b段階①): livekit_server_pinのUPDATE時の変更も
      -- 同じ理由(マスター画面からの正規の変更はservice_role経由にする、
      -- app/master/actions.ts参照)で拒否する。
      if new.livekit_server_pin is distinct from old.livekit_server_pin then
        raise exception 'livekit_server_pinはこの経路からは変更できません';
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- (3) livekit_room_claims表(docs/livekit-room-placement-plan.md 4-1節)。
--     「このルームが今どの台で開いているか」を長く記録する表ではなく、
--     2人以上がほぼ同時に3節(c)の計算に到達した時に同じ台へ揃えるため
--     だけの、短命な目印。
create table if not exists public.livekit_room_claims (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  server_id text not null,
  last_used_at timestamptz not null default now()
);
alter table public.livekit_room_claims enable row level security;

-- 通常の利用者(authenticated/anon)向けの読み書きポリシーは意図的に
-- 一切作らない。service_roleはRLSの対象外のため、下のSECURITY DEFINER
-- 関数経由、またはAPI Route側のservice_roleクライアントからのみ
-- 読み書きする(docs/room-membership-plan.md 3-1節のaccount_membersや、
-- 既存のrealtime_view_grants〈viewOnly専用の期限付き許可証〉と同じ
-- 「通常ロールからは直接触れない」考え方)。ポリシーが無いだけでは
-- テーブル単位のGRANTが残っていると紛らわしいため、権限もはっきり
-- 剥がしておく。
revoke all on table public.livekit_room_claims from public, anon, authenticated;
grant select, insert, update, delete on table public.livekit_room_claims to service_role;

-- (4) claim_livekit_room_server(4-2節(1))。3節(c)で初めて台を選ぶ時に
--     呼ぶ。2人以上がほぼ同時にここへ到達した場合、先に書き込めた方の
--     server_idに両方を揃える(on conflict do nothingで、ごく短い
--     race_window_seconds〈既定90秒、決めたことどおり〉以内の既存の記録は
--     上書きしない)。
create or replace function public.claim_livekit_room_server(
  p_room_id uuid,
  p_server_id text,
  p_race_window_seconds int default 90
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_server_id text;
begin
  insert into public.livekit_room_claims (room_id, server_id, last_used_at)
  values (p_room_id, p_server_id, now())
  on conflict (room_id) do update
    set server_id = excluded.server_id, last_used_at = excluded.last_used_at
    where public.livekit_room_claims.last_used_at
      < now() - (p_race_window_seconds || ' seconds')::interval;

  select server_id into v_server_id
  from public.livekit_room_claims
  where room_id = p_room_id;

  return v_server_id;
end;
$$;

revoke all on function public.claim_livekit_room_server(uuid, text, int) from public;
revoke all on function public.claim_livekit_room_server(uuid, text, int) from anon;
revoke all on function public.claim_livekit_room_server(uuid, text, int) from authenticated;
grant execute on function public.claim_livekit_room_server(uuid, text, int) to service_role;

-- (5) touch_livekit_room_claim(4-2節(2))。3節(0)(a)(b)で既に決まった台を、
--     トークンを発行するたびに毎回反映するだけの、無条件の上書き。
create or replace function public.touch_livekit_room_claim(
  p_room_id uuid,
  p_server_id text
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.livekit_room_claims (room_id, server_id, last_used_at)
  values (p_room_id, p_server_id, now())
  on conflict (room_id) do update
    set server_id = excluded.server_id, last_used_at = excluded.last_used_at;
$$;

revoke all on function public.touch_livekit_room_claim(uuid, text) from public;
revoke all on function public.touch_livekit_room_claim(uuid, text) from anon;
revoke all on function public.touch_livekit_room_claim(uuid, text) from authenticated;
grant execute on function public.touch_livekit_room_claim(uuid, text) to service_role;

-- 事後の確認: 列・表・2つの関数がそろっているかを確かめる。
-- 1つでも無ければ取り消す。
do $$
declare
  v_errors text := '';
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'accounts'
      and column_name = 'livekit_server_pin'
  ) then
    v_errors := v_errors || '; accounts.livekit_server_pin 列が無い';
  end if;

  if to_regclass('public.livekit_room_claims') is null then
    v_errors := v_errors || '; livekit_room_claims テーブルが無い';
  end if;

  if to_regprocedure('public.claim_livekit_room_server(uuid, text, int)') is null then
    v_errors := v_errors || '; claim_livekit_room_server 関数が無い';
  end if;

  if to_regprocedure('public.touch_livekit_room_claim(uuid, text)') is null then
    v_errors := v_errors || '; touch_livekit_room_claim 関数が無い';
  end if;

  if v_errors <> '' then
    raise exception 'livekit_room_placement: 事後確認に失敗しました%。取り消します。', v_errors;
  end if;
end $$;

commit;
