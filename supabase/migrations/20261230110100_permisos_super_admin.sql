-- =====================================================================
-- Super administrador: todo lo que puede un admin, más los backups.
-- - Hay uno solo. Se asigna por SQL (ver README), nunca desde la app.
-- - Un admin no puede darse ese rol ni tocar el usuario del super administrador.
-- =====================================================================
create unique index perfiles_un_super_admin on public.perfiles (rol) where rol = 'super_admin';

create function public.es_super_admin()
returns boolean language sql stable set search_path = public as $$
  select coalesce(public.rol_actual() = 'super_admin', false)
$$;
revoke execute on function public.es_super_admin() from public, anon;
grant execute on function public.es_super_admin() to authenticated;

create or replace function public.es_admin()   -- admin o super administrador
returns boolean language sql stable as $$
  select coalesce(public.rol_actual() in ('admin', 'super_admin'), false)
$$;

create or replace function public.es_staff_local()   -- admin, super administrador o caja
returns boolean language sql stable as $$
  select coalesce(public.rol_actual() in ('admin', 'super_admin', 'caja'), false)
$$;

-- Donde se admite 'admin' también entra el super administrador; al revés no.
create or replace function public._requerir_rol(variadic p_roles public.rol_usuario[])
returns public.rol_usuario
language plpgsql stable security definer set search_path = public as $$
declare v_rol public.rol_usuario := public.rol_actual();
begin
  if v_rol is null
     or not (v_rol = any (p_roles) or (v_rol = 'super_admin' and 'admin' = any (p_roles))) then
    perform public._error('No tenés permiso para esta operación.');
  end if;
  return v_rol;
end $$;

-- ---------- usuarios ----------
drop policy perfiles_admin on public.perfiles;
create policy perfiles_admin on public.perfiles
  for all to authenticated
  using (public.es_admin() and (rol <> 'super_admin' or public.es_super_admin()))
  with check (public.es_admin() and (rol <> 'super_admin' or public.es_super_admin()));

-- ---------- backups: solo el super administrador ----------
create or replace function public.exportar_backup()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t      text;
  v_data jsonb := '{}';
  v_filas jsonb;
begin
  perform public._requerir_rol('super_admin');
  foreach t in array public._tablas_backup() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id), ''[]'') from public.%I x', t)
      into v_filas;
    v_data := v_data || jsonb_build_object(t, v_filas);
  end loop;

  return jsonb_build_object(
    'formato', 'stock-polleria-backup',
    'version', 1,
    'creado_at', now(),
    'creado_por', (select email from auth.users where id = auth.uid()),
    -- solo de referencia: las cuentas y contraseñas viven en Supabase Auth y no se copian
    'usuarios', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email)), '[]') from auth.users),
    'datos', v_data
  );
end $$;

-- Igual que antes, más el cuidado del rol super_admin.
create or replace function public.restaurar_backup(p_backup jsonb, p_confirmacion text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t          text;
  v_datos    jsonb := p_backup->'datos';
  v_yo       public.perfiles%rowtype;
  v_perfiles jsonb;
  v_conteo   jsonb := '{}';
  v_n        bigint;
begin
  perform public._requerir_rol('super_admin');
  if p_confirmacion is distinct from 'RESTAURAR' then
    perform public._error('Falta la confirmación.');
  end if;
  if p_backup->>'formato' is distinct from 'stock-polleria-backup' or jsonb_typeof(v_datos) <> 'object' then
    perform public._error('El archivo no es un backup de este sistema.');
  end if;
  if (p_backup->>'version')::int > 1 then
    perform public._error('El backup es de una versión más nueva del sistema.');
  end if;

  select * into v_yo from public.perfiles where id = auth.uid();

  -- el único super administrador es quien restaura: cualquier otro del archivo entra como admin
  select coalesce(jsonb_agg(case when p->>'rol' = 'super_admin' then p || '{"rol": "admin"}' else p end), '[]')
    into v_perfiles
  from jsonb_array_elements(coalesce(v_datos->'perfiles', '[]')) p;

  -- backups anteriores a los apartados: se conservan los actuales
  if not v_datos ? 'categorias' then
    v_datos := v_datos || jsonb_build_object('categorias',
      (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.categorias c));
  end if;
  -- backups anteriores a la reserva para el local
  v_datos := v_datos || jsonb_build_object('productos',
    (select coalesce(jsonb_agg('{"reserva_local": 0}'::jsonb || p), '[]')
     from jsonb_array_elements(coalesce(v_datos->'productos', '[]')) p));

  execute 'truncate ' || (select string_agg(format('public.%I', x), ', ') from unnest(public._tablas_backup()) x)
       || ' restart identity';

  foreach t in array public._tablas_backup() loop
    if t = 'perfiles' then
      -- solo usuarios que existen en Auth de este proyecto
      insert into public.perfiles
      select r.* from jsonb_populate_recordset(null::public.perfiles, v_perfiles) r
      where exists (select 1 from auth.users u where u.id = r.id);
    else
      execute format(
        'insert into public.%1$I overriding system value
         select * from jsonb_populate_recordset(null::public.%1$I, $1)', t)
      using coalesce(v_datos->t, '[]');
    end if;
    get diagnostics v_n = row_count;
    v_conteo := v_conteo || jsonb_build_object(t, v_n);

    if t <> 'configuracion' and t <> 'perfiles' then
      execute format(
        'select setval(pg_get_serial_sequence(''public.%1$I'', ''id''),
                       coalesce((select max(id) from public.%1$I), 0) + 1, false)', t);
    end if;
  end loop;

  -- backups anteriores al pago combinado: el medio de pago estaba solo en la venta
  insert into public.venta_pagos (venta_id, medio_pago, monto)
  select v.id, v.medio_pago, v.total from public.ventas_local v
  where v.medio_pago is not null
    and not exists (select 1 from public.venta_pagos p where p.venta_id = v.id);

  if not exists (select 1 from public.configuracion) then
    insert into public.configuracion (id) values (1);
  end if;
  -- quien restaura nunca se queda afuera ni pierde el rol, aunque el archivo sea anterior
  if not exists (select 1 from public.perfiles where id = v_yo.id) then
    insert into public.perfiles values (v_yo.*);
  else
    update public.perfiles set rol = 'super_admin', activo = true where id = v_yo.id;
  end if;

  return v_conteo;
end $$;
