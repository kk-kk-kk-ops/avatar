-- ②-b段階①(2026-11-28_livekit_room_placement.sql)と、その元に戻すSQL
-- (同フォルダの...rollback.sql)を、本番適用前に1つのトランザクションの
-- 中で通して試す予行演習SQL。
--
-- 内容: 本体をそのまま適用した後、
-- R1 accounts.livekit_server_pin列が追加され、既存行が全部nullのまま
--    であること。
-- R2 authenticated(実在する契約の持ち主になりすます)で、自分の契約の
--    livekit_server_pinをUPDATEしようとするとエラーになること。
-- R3 service_role ならUPDATEできること。
-- R4 authenticated で livekit_room_claims を select すると0行、または
--    権限のエラーになること(どちらになったかを結果に出す)。
-- R5 authenticated で claim_livekit_room_server を実行するとエラーに
--    なること。
-- R6 service_role で claim_livekit_room_server(実在のルームのid,
--    'node-1') を呼ぶと'node-1'が返り、続けて同じルームでclaim_
--    livekit_room_server(同じid, 'node-2') を呼ぶと、90秒以内なので
--    'node-1'が返ること。
-- R7 touch_livekit_room_claim(同じid, 'node-2') を呼ぶと、server_idが
--    'node-2'になること。
-- を確かめる。続けて元に戻すSQLを適用し、列・表・関数が消えたこと、
-- 保護の関数が元の定義に戻ったことを確かめる。
--
-- begin ... rollback で囲んでいるため、実行しても本番データ・本番の列・
-- 関数は一切変化しない(結果を見るためだけのSQL)。実在のaccounts/rooms
-- の行を1件selectして使うが、値は一切書き換えない(livekit_server_pinの
-- UPDATEもトランザクション全体のrollbackで取り消される)。
--
-- 適用方法: Supabase の SQL Editor で、このファイルの内容をそのまま
-- 直接実行する。最後にdo $$ … raise exception … end $$;で
-- 'RESULT:...'という1行がエラーとして表示される(raise exceptionに
-- よるもので、これによってトランザクション全体がrollbackされる)。
-- 末尾のrollback;は到達しないが、保険として書いてある。
--
-- なりすましの設定(set local role・request.jwt.claims)は、確かめる
-- たびにreset role・空文字での上書きで元に戻す(前の予行演習でclaimsが
-- 残って結果がずれたことがあるため)。
--
-- ほかの2つのファイルとの関係: 本体(2026-11-28_livekit_room_placement.sql)
-- と、元に戻すSQL(同...rollback.sql)の中身を、begin;・commit;を除いて
-- そのまま下に書き写している(文面は本体・元に戻すSQLと完全に一致
-- させること。直す場合は3つのファイルとも直す)。
--
-- 期待するRESULTの予想(livekit_room_claimsのテーブル権限を
-- revoke/grantではっきり剥がしたため、R4は権限エラーになるはずと予想。
-- R2・R5はsqlerrmの文字列に判定したい言葉が含まれるかで厳密に判定する):
-- RESULT:R1=t R2=t R3=t R4=t(権限エラー) R5=t R6=t(node-1,node-1) R7=t | rollback:objects=0

begin;

-- ============================================================
-- 本体(2026-11-28_livekit_room_placement.sql)をそのまま実行する。
-- ============================================================

alter table public.accounts
  add column if not exists livekit_server_pin text;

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
      if new.trial_ends_at is not null or new.trial_used is true then
        raise exception 'trial_ends_at/trial_usedはこの経路からは設定できません';
      end if;
      if new.stripe_customer_id is not null
         or new.stripe_subscription_id is not null then
        raise exception 'stripe_customer_id/stripe_subscription_idはこの経路からは設定できません';
      end if;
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
      if new.stripe_customer_id is distinct from old.stripe_customer_id
         or new.stripe_subscription_id is distinct from old.stripe_subscription_id then
        raise exception 'stripe_customer_id/stripe_subscription_idはこの経路からは変更できません';
      end if;
      if new.livekit_server_id is distinct from old.livekit_server_id then
        raise exception 'livekit_server_idはこの経路からは変更できません';
      end if;
      if new.livekit_server_pin is distinct from old.livekit_server_pin then
        raise exception 'livekit_server_pinはこの経路からは変更できません';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create table if not exists public.livekit_room_claims (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  server_id text not null,
  last_used_at timestamptz not null default now()
);
alter table public.livekit_room_claims enable row level security;

revoke all on table public.livekit_room_claims from public, anon, authenticated;
grant select, insert, update, delete on table public.livekit_room_claims to service_role;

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

-- ============================================================
-- 確かめるために使う、実在のaccounts/roomsの行を1件選ぶ
-- (値は読むだけで、このSQL自体では書き換えない)。
-- ============================================================

do $$
declare
  v_account uuid;
  v_owner uuid;
  v_room uuid;
begin
  select a.id, a.owner_user_id, r.id
    into v_account, v_owner, v_room
  from public.accounts a
  join public.rooms r on r.account_id = a.id
  order by a.created_at asc
  limit 1;

  if v_account is null or v_room is null then
    raise exception 'rehearsal: accounts/roomsに確かめられる行が無い';
  end if;

  perform set_config('test.account_id', v_account::text, true);
  perform set_config('test.owner_id', v_owner::text, true);
  perform set_config('test.room_id', v_room::text, true);
end $$;

-- ============================================================
-- R1〜R7の確認
-- ============================================================

select set_config('test.out', 'R1=', true);

-- R1: livekit_server_pin列があり、全部の行がnull → t
do $$
declare
  v_has_col boolean;
  v_non_null int;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'accounts'
      and column_name = 'livekit_server_pin'
  ) into v_has_col;

  select count(*) into v_non_null
  from public.accounts
  where livekit_server_pin is not null;

  if v_has_col and v_non_null = 0 then
    perform set_config('test.out', current_setting('test.out', true) || 't', true);
  else
    perform set_config('test.out', current_setting('test.out', true) || 'f', true);
  end if;
end $$;

select set_config('test.out', current_setting('test.out', true) || ' R2=', true);

-- R2: authenticated(実在の持ち主になりすます)で自分の契約のpinをUPDATE
--     しようとする → エラー(t)
do $$
declare
  v_owner text := current_setting('test.owner_id');
  v_account text := current_setting('test.account_id');
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_owner, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  update public.accounts set livekit_server_pin = 'node-1' where id = v_account::uuid;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('test.out', current_setting('test.out', true) || 'f', true);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if sqlerrm like '%livekit_server_pin%' then
    perform set_config('test.out', current_setting('test.out', true) || 't', true);
  else
    perform set_config('test.out', current_setting('test.out', true) || 'f:E:' || sqlerrm, true);
  end if;
end $$;

select set_config('test.out', current_setting('test.out', true) || ' R3=', true);

-- R3: service_role ならUPDATEできる → t
do $$
declare
  v_account text := current_setting('test.account_id');
begin
  set local role service_role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  update public.accounts set livekit_server_pin = 'node-1' where id = v_account::uuid;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('test.out', current_setting('test.out', true) || 't', true);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('test.out', current_setting('test.out', true) || 'f:E:' || sqlerrm, true);
end $$;

select set_config('test.out', current_setting('test.out', true) || ' R4=', true);

-- R4: (2)でテーブル権限をrevoke/grantではっきり剥がしたため、
--     authenticatedでlivekit_room_claimsをselectすると権限エラーに
--     なるのが正しい。権限エラーならt(権限エラー)、0行ならf(0行)、
--     それ以外はf:E:sqlerrmを出す。
do $$
declare
  v_owner text := current_setting('test.owner_id');
  v_count int;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_owner, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  select count(*) into v_count from public.livekit_room_claims;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if v_count = 0 then
    perform set_config('test.out', current_setting('test.out', true) || 'f(0行)', true);
  else
    perform set_config('test.out', current_setting('test.out', true) || 'f:E:想定外の行数(' || v_count::text || ')', true);
  end if;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if sqlerrm like '%permission denied%' then
    perform set_config('test.out', current_setting('test.out', true) || 't(権限エラー)', true);
  else
    perform set_config('test.out', current_setting('test.out', true) || 'f:E:' || sqlerrm, true);
  end if;
end $$;

select set_config('test.out', current_setting('test.out', true) || ' R5=', true);

-- R5: authenticatedでclaim_livekit_room_serverを実行 → エラー(t)
do $$
declare
  v_owner text := current_setting('test.owner_id');
  v_room text := current_setting('test.room_id');
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_owner, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform public.claim_livekit_room_server(v_room::uuid, 'node-1');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('test.out', current_setting('test.out', true) || 'f', true);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if sqlerrm like '%permission denied%' then
    perform set_config('test.out', current_setting('test.out', true) || 't', true);
  else
    perform set_config('test.out', current_setting('test.out', true) || 'f:E:' || sqlerrm, true);
  end if;
end $$;

select set_config('test.out', current_setting('test.out', true) || ' R6=', true);

-- R6: service_roleでclaim_livekit_room_server(room,'node-1') → 'node-1'
--     続けて同じroomでclaim_livekit_room_server(room,'node-2') → 90秒以内
--     なので'node-1'のまま → t
do $$
declare
  v_room text := current_setting('test.room_id');
  v_result1 text;
  v_result2 text;
begin
  set local role service_role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select public.claim_livekit_room_server(v_room::uuid, 'node-1') into v_result1;
  select public.claim_livekit_room_server(v_room::uuid, 'node-2') into v_result2;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if v_result1 = 'node-1' and v_result2 = 'node-1' then
    perform set_config('test.out', current_setting('test.out', true) || 't(' || v_result1 || ',' || v_result2 || ')', true);
  else
    perform set_config('test.out', current_setting('test.out', true) || 'f(' || coalesce(v_result1, 'null') || ',' || coalesce(v_result2, 'null') || ')', true);
  end if;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('test.out', current_setting('test.out', true) || 'f:E:' || sqlerrm, true);
end $$;

select set_config('test.out', current_setting('test.out', true) || ' R7=', true);

-- R7: touch_livekit_room_claim(room,'node-2') → server_idが'node-2'になる → t
do $$
declare
  v_room text := current_setting('test.room_id');
  v_server text;
begin
  set local role service_role;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.touch_livekit_room_claim(v_room::uuid, 'node-2');
  select server_id into v_server from public.livekit_room_claims where room_id = v_room::uuid;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if v_server = 'node-2' then
    perform set_config('test.out', current_setting('test.out', true) || 't', true);
  else
    perform set_config('test.out', current_setting('test.out', true) || 'f(' || coalesce(v_server, 'null') || ')', true);
  end if;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('test.out', current_setting('test.out', true) || 'f:E:' || sqlerrm, true);
end $$;

-- ============================================================
-- 元に戻すSQL(2026-11-28_livekit_room_placement_rollback.sql)の
-- 中身をそのまま実行する。
-- ============================================================

drop function if exists public.touch_livekit_room_claim(uuid, text);
drop function if exists public.claim_livekit_room_server(uuid, text, int);
drop table if exists public.livekit_room_claims;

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
    end if;
  end if;

  return new;
end;
$$;

alter table public.accounts
  drop column if exists livekit_server_pin;

-- 消えたことの確認(残っているべきでないものの件数)。
do $$
declare
  v_remaining int := 0;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'accounts'
      and column_name = 'livekit_server_pin'
  ) then
    v_remaining := v_remaining + 1;
  end if;
  if to_regclass('public.livekit_room_claims') is not null then
    v_remaining := v_remaining + 1;
  end if;
  if to_regprocedure('public.claim_livekit_room_server(uuid, text, int)') is not null then
    v_remaining := v_remaining + 1;
  end if;
  if to_regprocedure('public.touch_livekit_room_claim(uuid, text)') is not null then
    v_remaining := v_remaining + 1;
  end if;

  perform set_config(
    'test.out',
    current_setting('test.out', true) || format(' | rollback:objects=%s', v_remaining),
    true
  );
end $$;

-- 結果を1行で表示する(これによってトランザクション全体がrollbackされる)。
do $$
begin
  raise exception 'RESULT:%', current_setting('test.out');
end $$;

rollback;
