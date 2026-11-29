-- ②-b段階①(2026-11-28_livekit_room_placement.sql)を元に戻すSQL。
--
-- 2つの関数(touch_livekit_room_claim・claim_livekit_room_server)・
-- livekit_room_claims表を先に消し、次にprevent_privileged_column_
-- self_write()をlivekit_server_pinの判定が無い元の定義に戻してから、
-- 最後にaccounts.livekit_server_pin列を消す(この順番を守らないと、
-- 列を先に消した時点でトリガー関数がまだlivekit_server_pinを参照した
-- ままになり、accountsへの他の書き込みがエラーになる)。
--
-- 注意: ②-bのコード(段階②以降)を本番に出した後にこのSQLを実行すると、
-- その時点でまだ存在しない列・関数を読み書きしようとして失敗する。
-- このSQLを実行する前に、必ず画面側・APIのコードを先に元に戻しておくこと。
--
-- 適用方法: Supabase の SQL Editor から、このファイルの内容をそのまま
-- 直接実行する。
--
-- ほかのファイルとの関係: 元に戻す対象の本体は、同じフォルダの
-- 2026-11-28_livekit_room_placement.sql。

begin;

drop function if exists public.touch_livekit_room_claim(uuid, text);
drop function if exists public.claim_livekit_room_server(uuid, text, int);
drop table if exists public.livekit_room_claims;

-- prevent_privileged_column_self_write()を、livekit_server_pinの判定が
-- 無い元の定義(consolidated_setup.sql 1b節と一字一句同じ、コメントも
-- 含む)に戻す。create or replace function なので、今あるトリガーには
-- そのまま反映される(トリガー自体の作り直しは不要)。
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

commit;
