# Pruebas locales de las migraciones

Corren contra un Postgres local (no Supabase). `stub_supabase.sql` simula `auth.users`, `auth.uid()` y los roles `anon` / `authenticated`.

```bash
createdb prueba
psql -d prueba -f supabase/tests/stub_supabase.sql
for f in supabase/migrations/*.sql; do psql -d prueba -v ON_ERROR_STOP=1 -f "$f"; done
psql -d prueba -f supabase/tests/pruebas.sql   # roles, RLS, pedidos, caja, fiado y consistencia de stock
for t in cuenta encargos caja; do psql -d prueba -f supabase/tests/pruebas_$t.sql; done   # la última debe terminar en "CAJA OK"
```

Con otra base recién creada (stub + migraciones), `pruebas_categorias.sql` debe terminar en "CATEGORIAS OK": apartados, imágenes, `datos/granja-lh.sql` y backups.

Con otra más, `pruebas_super_admin.sql` debe terminar en "SUPER ADMIN OK": un admin no ve backups ni puede tocar al super administrador, y el rol se conserva al restaurar archivos anteriores.

Con otra más, `pruebas_fiado_cobros.sql` debe terminar en "FIADO COBROS OK": el fiado de cada reparto baja con pagos parciales y totales, eligiendo la deuda o a la más vieja, anulaciones y backups.

La última consulta de `pruebas.sql` debe dar `ok = t` en todos los productos (stock = suma de movimientos).

## Carga simultánea (`concurrencia/`)

Repetirla cada vez que cambie `crear_pedido`, `crear_pedido_publico` o `_descontar_items`. Solo contra la base local: `datos.sql` reemplaza `auth.uid()`.

1. Postgres local en el puerto 5544 (socket `/tmp`, sin contraseña, `max_connections=150`), base `prueba` recién creada con el stub y todas las migraciones, y después `concurrencia/datos.sql`.
2. [PostgREST](https://github.com/PostgREST/postgrest/releases): `postgrest supabase/tests/concurrencia/postgrest.conf`.
3. `node supabase/tests/concurrencia/masivo.mjs 3000`: `correctos` = `confirmados` = `enBase`, `mal` vacío, `stockCuadra: true`.
4. Con la base recreada, `node supabase/tests/concurrencia/casos.mjs`: C1 0 duplicados, C4 un solo pedido, D sin "MAL", E todo cuadra. F muestra 2 porque prueba sin clave.
