-- 本番(2026-11-29):profiles.role の CHECK から 'guest' を消す。
-- 段階F・G の後、'guest' は使われていない(本番の guest は0行、コードも 'guest' を書き込まない)。
-- role は 'admin' か NULL だけを許す(NULL は CHECK を通る)。
begin;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin'));

commit;
