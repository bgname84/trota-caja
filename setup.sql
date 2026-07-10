-- ============================================================
--  Trota · Control de Caja — base de datos
--  Pega y corre COMPLETO en Supabase → SQL Editor → Run.
--  Es seguro correrlo más de una vez.
--
--  IMPORTANTE (hazlo también, en el dashboard):
--  Authentication → Sign In / Providers → Email →
--  DESACTIVA "Confirm email" (y deja "Allow new users to
--  sign up" ACTIVADO). Así los usuarios que agregues desde la
--  app pueden entrar de inmediato, sin correo de confirmación.
--  La protección real es la lista trota_usuarios de abajo:
--  quien no esté ahí no ve nada, aunque cree una cuenta.
-- ============================================================

-- 1) Correos con acceso a la caja (en minúsculas).
--    El usuario inicial es trota@trota.mx (en la app basta
--    escribir "trota"). Los demás se agregan desde la app.
create table if not exists public.trota_usuarios (
  email text primary key,
  constraint email_minusculas check (email = lower(email))
);

insert into public.trota_usuarios (email) values
  ('trota@trota.mx')
on conflict do nothing;

-- limpieza de un usuario de sonda creado durante las pruebas
delete from auth.users where email = 'sonda-borrame@trota.mx';

-- 2) Movimientos de la caja
create table if not exists public.trota_movimientos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  tipo text not null check (tipo in ('ingreso','egreso')),
  categoria text not null,
  concepto text not null default '',
  monto numeric(12,2) not null check (monto > 0),
  creado timestamptz not null default clock_timestamp()
);

-- 3) Saldo inicial de la caja (una sola fila)
create table if not exists public.trota_saldo (
  id int primary key default 1 check (id = 1),
  saldo_inicial numeric(12,2) not null default 0
);
insert into public.trota_saldo (id, saldo_inicial) values (1, 0) on conflict do nothing;

-- 4) Seguridad (RLS): solo usuarios autenticados CUYO CORREO esté
--    en trota_usuarios pueden leer o escribir. Aunque alguien cree
--    una cuenta por su lado, sin estar en la lista no ve nada.
alter table public.trota_usuarios    enable row level security;
alter table public.trota_movimientos enable row level security;
alter table public.trota_saldo       enable row level security;

create or replace function public.trota_autorizado()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trota_usuarios
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- cada quien puede verificar su propio acceso
drop policy if exists "ver mi acceso" on public.trota_usuarios;
create policy "ver mi acceso" on public.trota_usuarios
  for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

-- los usuarios autorizados administran la lista desde la app
drop policy if exists "leer usuarios" on public.trota_usuarios;
create policy "leer usuarios" on public.trota_usuarios
  for select to authenticated using (public.trota_autorizado());

drop policy if exists "agregar usuarios" on public.trota_usuarios;
create policy "agregar usuarios" on public.trota_usuarios
  for insert to authenticated with check (public.trota_autorizado());

drop policy if exists "quitar usuarios" on public.trota_usuarios;
create policy "quitar usuarios" on public.trota_usuarios
  for delete to authenticated using (public.trota_autorizado());

drop policy if exists "leer movimientos" on public.trota_movimientos;
create policy "leer movimientos" on public.trota_movimientos
  for select to authenticated using (public.trota_autorizado());

drop policy if exists "crear movimientos" on public.trota_movimientos;
create policy "crear movimientos" on public.trota_movimientos
  for insert to authenticated with check (public.trota_autorizado());

drop policy if exists "editar movimientos" on public.trota_movimientos;
create policy "editar movimientos" on public.trota_movimientos
  for update to authenticated using (public.trota_autorizado()) with check (public.trota_autorizado());

drop policy if exists "borrar movimientos" on public.trota_movimientos;
create policy "borrar movimientos" on public.trota_movimientos
  for delete to authenticated using (public.trota_autorizado());

drop policy if exists "leer saldo" on public.trota_saldo;
create policy "leer saldo" on public.trota_saldo
  for select to authenticated using (public.trota_autorizado());

drop policy if exists "crear saldo" on public.trota_saldo;
create policy "crear saldo" on public.trota_saldo
  for insert to authenticated with check (public.trota_autorizado());

drop policy if exists "editar saldo" on public.trota_saldo;
create policy "editar saldo" on public.trota_saldo
  for update to authenticated using (public.trota_autorizado()) with check (public.trota_autorizado());

-- 5) Restaurar respaldo en UNA transacción (todo o nada).
--    security invoker: corre con los permisos del usuario que llama,
--    así que las políticas RLS de arriba siguen aplicando.
create or replace function public.trota_reemplazar(movs jsonb, saldo numeric)
returns void
language plpgsql security invoker set search_path = public as $$
begin
  delete from trota_movimientos where true;
  insert into trota_movimientos (fecha, tipo, categoria, concepto, monto)
  select
    (m ->> 'fecha')::date,
    m ->> 'tipo',
    m ->> 'categoria',
    coalesce(m ->> 'concepto', ''),
    (m ->> 'monto')::numeric
  from jsonb_array_elements(coalesce(movs, '[]'::jsonb)) as m;
  insert into trota_saldo (id, saldo_inicial) values (1, saldo)
  on conflict (id) do update set saldo_inicial = excluded.saldo_inicial;
end $$;
