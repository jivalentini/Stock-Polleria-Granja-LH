\set ON_ERROR_STOP 1
-- desde acá el usuario Admin es super administrador (los backups son solo suyos)
reset role;
update perfiles set rol = 'super_admin' where nombre = 'Admin';
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
set role authenticated;
select saldo from clientes where id = 2;
select registrar_deuda(2, 12000, 'Deuda anterior al sistema');
select registrar_pago_fiado(2, 5000, 'transferencia', 'a cuenta');
\set ON_ERROR_STOP 0
select registrar_deuda(2, 0, 'x');
select registrar_deuda(2, 100, '  ');
select registrar_pago_fiado(2, 999999, 'efectivo');
\set ON_ERROR_STOP 1
select concepto, detalle, debe, haber, saldo from historial_cuenta(2);
select saldo from clientes where id = 2;
select concepto, debe, haber, saldo from historial_cuenta(1);
select saldo from clientes where id = 1;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
set role authenticated;
\set ON_ERROR_STOP 0
select registrar_deuda(1, 100, 'repartidor no puede');
select * from cargos_fiado;
\set ON_ERROR_STOP 1
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
set role authenticated;
select jsonb_array_length(exportar_backup()->'datos'->'cargos_fiado') as cargos_en_backup;
