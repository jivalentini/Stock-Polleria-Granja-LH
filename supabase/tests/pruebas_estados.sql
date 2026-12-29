-- requiere los datos de pruebas.sql
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
set role authenticated;
select crear_pedido(1,'[{"producto_id":2,"cantidad":1}]') as nuevo \gset
select (:'nuevo'::jsonb->>'pedido_id')::bigint as pid \gset
select cambiar_estado_pedido(:pid,'en_reparto');
select cambiar_estado_pedido(:pid,'preparado');
select estado from pedidos where id=:pid;
select cambiar_estado_pedido(:pid,'pendiente');
select estado from pedidos where id=:pid;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
set role authenticated;
select cambiar_estado_pedido(:pid,'en_reparto');
select cambiar_estado_pedido(:pid,'pendiente');  -- repartidor: falla
select marcar_entregado(:pid,'efectivo');
select cambiar_estado_pedido(:pid,'preparado');  -- entregado: falla
reset role;
