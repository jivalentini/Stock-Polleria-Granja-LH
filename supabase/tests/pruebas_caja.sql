-- Caja: pago combinado, salidas, consumo interno, cierre, cobros por reparto y backup anterior.
-- Correr después de pruebas.sql, pruebas_cuenta.sql y pruebas_encargos.sql. Falla si algo no da.
\set ON_ERROR_STOP 1
create or replace function pg_temp.debe_fallar(q text, esperado text) returns text language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    if sqlerrm not like '%' || esperado || '%' then raise exception 'error distinto al esperado: %', sqlerrm; end if;
    return 'ok: ' || sqlerrm;
  end;
  raise exception 'tenía que fallar: %', q;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
create temp table base as select (select stock from productos where id=1) s1, (select stock from productos where id=3) s3,
                                 (select saldo from clientes where id=2) saldo2;
grant select on base to authenticated;
set role authenticated;

select pg_temp.debe_fallar($$select registrar_salida_caja(100,'x')$$, 'No hay ninguna caja abierta');
select pg_temp.debe_fallar($$select abrir_caja(100,'noche')$$, 'Elegí el turno');
select abrir_caja(10000,'tarde') as caja \gset
select pg_temp.debe_fallar($$select abrir_caja(0,'tarde')$$, 'Ya hay una caja abierta');

-- 1 pollo (kg 3500 x 2 = 7000): 3000 efectivo + 2500 transferencia + 1500 fiado
select registrar_venta_local('[{"producto_id":1,"cantidad":2}]',
  '[{"medio_pago":"efectivo","monto":3000},{"medio_pago":"transferencia","monto":2500},{"medio_pago":"fiado","monto":1500}]',
  2, '11111111-1111-1111-1111-111111111111')->>'venta_id' as v1 \gset
-- reintento con la misma clave: no duplica
select (registrar_venta_local('[{"producto_id":1,"cantidad":2}]','[{"medio_pago":"efectivo","monto":7000}]',
  2, '11111111-1111-1111-1111-111111111111')->>'venta_id')::int = :v1 as no_duplica \gset
\if :no_duplica
\else
  \echo DUPLICA
  \quit 3
\endif
select pg_temp.debe_fallar($$select registrar_venta_local('[{"producto_id":1,"cantidad":2}]','[{"medio_pago":"efectivo","monto":6999}]')$$, 'Los pagos suman');
select pg_temp.debe_fallar($$select registrar_venta_local('[{"producto_id":1,"cantidad":2}]','[{"medio_pago":"fiado","monto":7000}]')$$, 'elegí el cliente');
select pg_temp.debe_fallar($$select registrar_venta_local('[{"producto_id":1,"cantidad":2}]','[{"medio_pago":"efectivo","monto":8000},{"medio_pago":"otro","monto":-1000}]')$$, 'datos inválidos');
select pg_temp.debe_fallar($$select registrar_venta_local('[{"producto_id":1,"cantidad":2}]','[{"medio_pago":"efectivo"}]')$$, 'datos inválidos');
select pg_temp.debe_fallar($$select registrar_venta_local('[{"producto_id":1,"cantidad":99999}]','[{"medio_pago":"efectivo","monto":1}]')$$, 'Stock insuficiente');
select pg_temp.debe_fallar($$insert into salidas_caja (caja_id,monto,motivo) values (1,1,'x')$$, 'permission denied');
select pg_temp.debe_fallar($$select * from _totales_caja(1)$$, 'permission denied');

-- segunda venta, combinada con fiado, que se anula entera
select registrar_venta_local('[{"producto_id":1,"cantidad":1}]',
  '[{"medio_pago":"efectivo","monto":500},{"medio_pago":"fiado","monto":3000}]', 2)->>'venta_id' as v2 \gset
select anular_venta_local(:v2,'se arrepintió');
select registrar_venta_local('[{"producto_id":3,"cantidad":1}]','[{"medio_pago":"efectivo","monto":5000}]')->>'venta_id' as v3 \gset

select registrar_salida_caja(1200,'Bolsas');
select registrar_salida_caja(900,'cargada mal') as s2 \gset
select anular_salida_caja(:s2);
select pg_temp.debe_fallar(format('select anular_salida_caja(%s)', :s2), 'ya está anulada');

select registrar_consumo_interno('[{"producto_id":3,"cantidad":2}]','Rotura · se cayó el maple');
select registrar_consumo_interno('[{"producto_id":1,"cantidad":1}]','Error') as c2 \gset
select anular_consumo_interno(:c2);
select pg_temp.debe_fallar($$select registrar_consumo_interno('[{"producto_id":3,"cantidad":1}]',' ')$$, 'Indicá el motivo');
select pg_temp.debe_fallar($$select cobros_por_reparto(current_date)$$, 'No tenés permiso');

-- esperado = 10000 + 3000 + 5000 - 1200 = 16800
create temp table r as select * from resumen_caja(:caja);
create temp table c as select * from cerrar_caja(16500,'faltaron 300');
select efectivo_esperado, diferencia, total_transferencia, total_fiado, total_salidas from c;
select pg_temp.debe_fallar(format('select anular_venta_local(%s,''tarde'')', :v3), 'ya está cerrada');
reset role;

do $$
begin
  assert (select efectivo_esperado = 16800 and efectivo = 8000 and transferencia = 2500 and fiado = 1500
                 and salidas = 1200 and ventas = 2 from r), 'resumen';
  assert (select diferencia = -300 and efectivo_esperado = 16800 and total_salidas = 1200 from c), 'cierre';
  assert (select medio_pago is null and total = 7000 from ventas_local where clave is not null), 'combinada sin medio único';
  assert (select saldo from clientes where id=2) = (select saldo2 + 1500 from base), 'saldo';
  assert (select stock from productos where id=1) = (select s1 - 2 from base), 'stock pollo';
  assert (select stock from productos where id=3) = (select s3 - 3 from base), 'stock maple';
  assert not exists (select 1 from productos p join movimientos_stock m on m.producto_id=p.id group by p.id having p.stock <> sum(m.cantidad)), 'movimientos';
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
set role authenticated;
select concepto, detalle, debe, saldo from historial_cuenta(2) limit 3;
select (select saldo from historial_cuenta(2) limit 1) = (select saldo from clientes where id=2) as historial_coincide;
select * from cobros_por_reparto((now() at time zone 'America/Argentina/Cordoba')::date);
-- backup nuevo ida y vuelta, y uno anterior (sin las tablas nuevas)
create temp table bk2 as select exportar_backup() as b;
create temp table antes2 as select (select count(*) from venta_pagos) vp, (select sum(monto) from venta_pagos) m,
  (select count(*) from consumo_items) ci, (select count(*) from salidas_caja) sc;
select restaurar_backup((select b from bk2),'RESTAURAR') is not null as restaurado;
select vp = (select count(*) from venta_pagos) and m = (select sum(monto) from venta_pagos)
   and ci = (select count(*) from consumo_items) and sc = (select count(*) from salidas_caja) as backup_ok from antes2;
select restaurar_backup((select jsonb_set(b,'{datos}',(b->'datos') - 'venta_pagos' - 'salidas_caja' - 'consumos_internos' - 'consumo_items'
  || jsonb_build_object('movimientos_stock', (select jsonb_agg(m - 'consumo_id') from jsonb_array_elements(b->'datos'->'movimientos_stock') m))) from bk2),'RESTAURAR') is not null as anterior_restaurado;
select count(*) as sin_pagos from ventas_local v where medio_pago is not null and not exists (select 1 from venta_pagos p where p.venta_id=v.id);
select restaurar_backup((select b from bk2),'RESTAURAR') is not null as restaurado_final;
reset role;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
set role authenticated;
select pg_temp.debe_fallar($$select registrar_consumo_interno('[{"producto_id":3,"cantidad":1}]','x')$$, 'No tenés permiso');
select pg_temp.debe_fallar($$select abrir_caja(0,'tarde')$$, 'No tenés permiso');
do $$ begin assert (select count(*) from venta_pagos) = 0 and (select count(*) from salidas_caja) = 0
  and (select count(*) from consumos_internos) = 0, 'el repartidor no ve la caja'; end $$;
reset role;
\echo CAJA OK
