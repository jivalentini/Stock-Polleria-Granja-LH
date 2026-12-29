# Pruebas locales de las migraciones

Corren contra un Postgres local (no Supabase). `stub_supabase.sql` simula `auth.users`, `auth.uid()` y los roles `anon` / `authenticated`.

```bash
createdb prueba
psql -d prueba -f supabase/tests/stub_supabase.sql
for f in supabase/migrations/*.sql; do psql -d prueba -v ON_ERROR_STOP=1 -f "$f"; done
psql -d prueba -f supabase/tests/pruebas.sql   # roles, RLS, pedidos, caja, fiado y consistencia de stock
for t in cuenta encargos caja; do psql -d prueba -f supabase/tests/pruebas_$t.sql; done   # la última debe terminar en "CAJA OK"
```

La última consulta de `pruebas.sql` debe dar `ok = t` en todos los productos (stock = suma de movimientos).
