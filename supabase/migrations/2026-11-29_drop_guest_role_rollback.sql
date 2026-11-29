-- 元に戻す(2026-11-29):profiles.role の CHECK を、'admin' と 'guest' を許す元の形に戻す。
begin;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'guest'));

commit;
