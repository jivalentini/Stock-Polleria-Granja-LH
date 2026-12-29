-- =====================================================================
-- Apartados (categorías) e imagen por producto
-- Las columnas nuevas admiten null para poder restaurar backups anteriores.
-- La versión anterior de la app sigue funcionando con esta migración.
-- =====================================================================
create table public.categorias (
  id          bigint generated always as identity primary key,
  nombre      text not null,
  nota        text,                          -- aclaración del título en la lista de precios (p. ej. "x 500 g")
  orden       integer not null default 0,
  created_at  timestamptz not null default now()
);
create unique index categorias_nombre_uq on public.categorias (lower(nombre));

alter table public.categorias enable row level security;
revoke all on public.categorias from anon, authenticated;
grant select on public.categorias to authenticated;
create policy categorias_select on public.categorias
  for select to authenticated using (public.rol_actual() is not null);

alter table public.productos
  add column categoria_id bigint references public.categorias (id),
  add column orden        integer,           -- posición dentro del apartado
  add column imagen       text;              -- nombre del archivo en el bucket "productos"
create index productos_categoria_idx on public.productos (categoria_id);

grant insert (categoria_id, orden, imagen), update (categoria_id, orden, imagen)
  on public.productos to authenticated;

-- ---------- catálogo público: apartado e imagen ----------
drop function public.catalogo_publico();
create function public.catalogo_publico()
returns table (id bigint, nombre text, descripcion text, unidad public.unidad_medida,
               precio numeric, stock_disponible numeric,
               categoria text, categoria_nota text, imagen text)
language sql stable security definer set search_path = public as $$
  select p.id, p.nombre, p.descripcion, p.unidad, p.precio, trim_scale(public.disponible_pedidos(p)),
         c.nombre, c.nota, p.imagen
  from public.productos p
  left join public.categorias c on c.id = p.categoria_id
  where p.activo and p.visible_web
  order by c.orden nulls last, c.nombre, p.orden nulls last, p.nombre
$$;
revoke execute on function public.catalogo_publico() from public;
grant execute on function public.catalogo_publico() to anon, authenticated;

-- ---------- imágenes (Supabase Storage) ----------
-- Lectura pública; solo el admin sube y borra. La app las achica antes de subirlas.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('productos', 'productos', true, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

create policy productos_imagenes_select on storage.objects
  for select to authenticated using (bucket_id = 'productos' and public.es_admin());
create policy productos_imagenes_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'productos' and public.es_admin());
create policy productos_imagenes_delete on storage.objects
  for delete to authenticated using (bucket_id = 'productos' and public.es_admin());

-- ---------- backups ----------
create or replace function public._tablas_backup()
returns text[] language sql immutable as $$
  select array['configuracion', 'repartos', 'localidades', 'perfiles', 'categorias', 'productos', 'clientes',
               'cajas', 'pedidos', 'pedido_items', 'ventas_local', 'venta_items', 'venta_pagos',
               'salidas_caja', 'consumos_internos', 'consumo_items',
               'pagos_fiado', 'cargos_fiado', 'movimientos_stock']
$$;

-- Igual que antes, más el manejo de archivos sin apartados o sin reserva_local.
create or replace function public.restaurar_backup(p_backup jsonb, p_confirmacion text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t          text;
  v_datos    jsonb := p_backup->'datos';
  v_yo       public.perfiles%rowtype;
  v_conteo   jsonb := '{}';
  v_n        bigint;
begin
  perform public._requerir_rol('admin');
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
      select r.* from jsonb_populate_recordset(null::public.perfiles, coalesce(v_datos->'perfiles', '[]')) r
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
  -- quien restaura nunca se queda afuera
  if not exists (select 1 from public.perfiles where id = v_yo.id) then
    insert into public.perfiles values (v_yo.*);
  else
    update public.perfiles set rol = 'admin', activo = true where id = v_yo.id;
  end if;

  return v_conteo;
end $$;
