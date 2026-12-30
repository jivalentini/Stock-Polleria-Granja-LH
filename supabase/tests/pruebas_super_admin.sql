-- Super administrador, usuarios y backups. Base recién creada con el stub y las migraciones.
-- Cada control corta con error si falla; al final muestra "SUPER ADMIN OK".
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'super@x'), ('00000000-0000-0000-0000-0000000000a1', 'admin@x'),
  ('00000000-0000-0000-0000-0000000000c1', 'caja@x'), ('00000000-0000-0000-0000-0000000000f1', 'nuevo@x');
insert into perfiles (id, nombre, rol) values
  ('00000000-0000-0000-0000-0000000000e1', 'Super', 'super_admin'), ('00000000-0000-0000-0000-0000000000a1', 'Admin', 'admin'),
  ('00000000-0000-0000-0000-0000000000c1', 'Caja', 'caja');

-- admin: sigue trabajando igual, sin backups y sin poder tocar al super administrador
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
set role authenticated;
select crear_producto('pechuga', 'kg', 5000, 19);
do $$ declare n int; begin
  begin perform exportar_backup(); assert false, 'admin exporta'; exception when assert_failure then raise; when others then
    assert sqlerrm like 'No tenés permiso%', sqlerrm; end;
  begin perform restaurar_backup('{"formato":"stock-polleria-backup","version":1,"datos":{}}', 'RESTAURAR'); assert false, 'admin restaura';
  exception when assert_failure then raise; when others then assert sqlerrm like 'No tenés permiso%', sqlerrm; end;
  assert (select count(*) from perfiles) = 3, 'admin ve a todos';
  update perfiles set rol = 'caja' where nombre = 'Super'; get diagnostics n = row_count; assert n = 0, 'admin baja al super';
  update perfiles set activo = false where nombre = 'Super'; get diagnostics n = row_count; assert n = 0, 'admin desactiva al super';
  delete from perfiles where nombre = 'Super'; get diagnostics n = row_count; assert n = 0, 'admin borra al super';
  begin update perfiles set rol = 'super_admin' where id = auth.uid(); assert false, 'admin se sube';
  exception when insufficient_privilege then null; end;
  begin insert into perfiles (id, nombre, rol) values ('00000000-0000-0000-0000-0000000000f1', 'N', 'super_admin'); assert false, 'admin crea super';
  exception when insufficient_privilege then null; end;
  update perfiles set nombre = 'Caja 2' where nombre = 'Caja'; get diagnostics n = row_count; assert n = 1, 'admin edita caja';
end $$;
reset role;

-- caja: tampoco
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
set role authenticated;
do $$ begin
  begin perform exportar_backup(); assert false, 'caja exporta'; exception when assert_failure then raise; when others then
    assert sqlerrm like 'No tenés permiso%', sqlerrm; end;
end $$;
reset role;

-- super administrador: todo lo del admin, más backups
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', false);
set role authenticated;
select crear_producto('muslo', 'kg', 4000, 5);
select ajustar_stock(1, 'ingreso', 1, null);
do $$ declare n int; begin
  update productos set precio = 5100 where id = 1; get diagnostics n = row_count; assert n = 1, 'super edita productos';
  update configuracion set telefono = '1'; get diagnostics n = row_count; assert n = 1, 'super edita configuracion';
  update perfiles set nombre = 'Yo' where id = auth.uid(); get diagnostics n = row_count; assert n = 1, 'super edita su nombre';
  begin update perfiles set rol = 'super_admin' where nombre = 'Admin'; assert false, 'dos super';
  exception when unique_violation then null; end;
end $$;
create temp table nuevo as select exportar_backup() as b;
select restaurar_backup((select b from nuevo), 'RESTAURAR') is not null as restaurado;
do $$ begin assert (select exportar_backup()->'datos' = b->'datos' from nuevo), 'ida y vuelta'; end $$;

-- backup anterior al rol: quien restaura figura como admin en el archivo y sigue siendo super
select restaurar_backup((select jsonb_set(b, '{datos,perfiles}', (select jsonb_agg(
    case when p->>'rol' = 'super_admin' then p || '{"rol":"admin"}' else p end) from jsonb_array_elements(b->'datos'->'perfiles') p)) from nuevo), 'RESTAURAR') is not null;
do $$ begin
  assert (select array_agg(nombre || ' ' || rol order by nombre) from perfiles) = array['Admin admin', 'Caja 2 caja', 'Yo super_admin'], 'backup anterior';
end $$;

-- archivo con otro super administrador: entra como admin
select restaurar_backup((select jsonb_set(b, '{datos,perfiles}', (select jsonb_agg(
    case p->>'rol' when 'super_admin' then p || '{"rol":"admin"}' when 'admin' then p || '{"rol":"super_admin"}' else p end)
    from jsonb_array_elements(b->'datos'->'perfiles') p)) from nuevo), 'RESTAURAR') is not null;
do $$ begin
  assert (select array_agg(nombre || ' ' || rol order by nombre) from perfiles) = array['Admin admin', 'Caja 2 caja', 'Yo super_admin'], 'otro super';
end $$;
-- archivo sin perfiles: quien restaura conserva su acceso
select restaurar_backup((select b #- '{datos,perfiles}' from nuevo), 'RESTAURAR') is not null;
do $$ begin assert (select array_agg(nombre || ' ' || rol) from perfiles) = array['Yo super_admin'], 'sin perfiles'; end $$;
reset role;
select 'SUPER ADMIN OK' as resultado;
