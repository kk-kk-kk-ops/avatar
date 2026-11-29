-- 予行演習(2026-11-29):profiles.role の CHECK から 'guest' を消す。
-- 最後に raise exception で全部取り消すので、データベースは何も変わらない。
-- 期待する結果:エラー文に RESULT:def=CHECK ((role = 'admin'::text)) guest_update_sqlstate=23514 のように出る
-- (23514 は CHECK 違反。guest への書き換えが断られたことを示す)。
begin;

do $$
declare
  v_def text;
  v_state text := 'none';
begin
  alter table public.profiles drop constraint if exists profiles_role_check;
  alter table public.profiles add constraint profiles_role_check check (role in ('admin'));

  select pg_get_constraintdef(oid) into v_def
  from pg_constraint
  where conrelid = 'public.profiles'::regclass and conname = 'profiles_role_check';

  begin
    update public.profiles set role = 'guest'
    where user_id = (select user_id from public.profiles order by user_id limit 1);
  exception when others then
    v_state := sqlstate;
  end;

  raise exception 'RESULT:def=% guest_update_sqlstate=%', v_def, v_state;
end $$;

rollback;
