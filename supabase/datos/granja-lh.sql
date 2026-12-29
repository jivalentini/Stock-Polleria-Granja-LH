-- =====================================================================
-- Datos de Granja LH: apartados, lista de precios y contacto.
-- NO es una migración: se corre una sola vez, después de 20261229160000.
-- Los productos anteriores no se borran (pueden tener pedidos y ventas):
-- quedan inactivos. No toca el stock: los nuevos entran en 0.
-- =====================================================================
begin;

insert into public.categorias (nombre, nota, orden) values
  ('Pollo y derivados', null, 1),
  ('Huevos blancos', null, 2),
  ('Condimentos', 'x 500 g', 3)
on conflict (lower(nombre)) do update set nota = excluded.nota, orden = excluded.orden;

update public.productos set activo = false where activo;

insert into public.productos (nombre, unidad, precio, activo, categoria_id, orden)
select v.nombre, 'unidad', v.precio, v.activo, c.id, v.orden
from (values
  ('Pollo y derivados', 1, 'Pollo Prosavic (5, 6 y 7)', 58000, true),
  ('Pollo y derivados', 2, 'Pata muslo 15 kg',          43500, true),
  ('Pollo y derivados', 3, 'Suprema 5 kg',              32000, true),
  ('Pollo y derivados', 4, 'Alita 15 kg',               38000, false),   -- tachado en la lista
  ('Pollo y derivados', 5, 'Carne mecanizada 20 kg',    28000, true),
  ('Pollo y derivados', 6, 'Pan rallado 10 kg',         17000, true),
  ('Pollo y derivados', 7, 'Pan rallado 5 kg',           9000, false),   -- tachado en la lista
  -- "Columna - Fila": la lista de precios los muestra como tabla
  ('Huevos blancos', 1, 'Huevo N°1 - Cajón (12 maples)',      54000, true),
  ('Huevos blancos', 2, 'Huevo N°2 - Cajón (12 maples)',      50000, true),
  ('Huevos blancos', 3, 'Huevo N°1 - Medio cajón (6 maples)', 28000, true),
  ('Huevos blancos', 4, 'Huevo N°2 - Medio cajón (6 maples)', 26000, true),
  ('Huevos blancos', 5, 'Huevo N°1 - 3 maples',               14500, true),
  ('Huevos blancos', 6, 'Huevo N°2 - 3 maples',               13500, true),
  ('Condimentos', 1, 'Arroz amarillo x 500 g', 3000, true),
  ('Condimentos', 2, 'Orégano x 500 g',        3000, true),
  ('Condimentos', 3, 'Pizza x 500 g',          3000, true),
  ('Condimentos', 4, 'Comino x 500 g',         2000, true),
  ('Condimentos', 5, 'Ají molido x 500 g',     4000, true),
  ('Condimentos', 6, 'Provenzal x 500 g',      3000, true),
  ('Condimentos', 7, 'Pimentón x 500 g',       3000, true),
  ('Condimentos', 8, 'Chimichurri x 500 g',    3000, true)
) v (categoria, orden, nombre, precio, activo)
join public.categorias c on lower(c.nombre) = lower(v.categoria);

update public.configuracion
set nombre_local = 'Granja LH', logo_url = 'logo.png',
    direccion = 'Córdoba 3694, Santo Tomé', telefono = '+54 9 3425 978455'
where id = 1;

commit;
