import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthProvider'
import { RequireRol } from './auth/RequireRol'
import { configFaltante } from './lib/supabase'
import Layout from './components/Layout'
import Login from './pages/Login'
import Productos from './pages/admin/Productos'
import Clientes from './pages/admin/Clientes'
import Repartos from './pages/admin/Repartos'
import Usuarios from './pages/admin/Usuarios'
import Backups from './pages/admin/Backups'
import Cobros from './pages/admin/Cobros'
import Caja from './pages/caja/Caja'
import Pedidos from './pages/pedidos/Pedidos'
import MisPedidos from './pages/repartidor/MisPedidos'
import Catalogo from './pages/publico/Catalogo'

export default function App() {
  if (configFaltante)
    return (
      <p className="centrado error">
        Faltan VITE_SUPABASE_URL y/o VITE_SUPABASE_ANON_KEY en .env.local. Completalas y reiniciá <code>npm run dev</code>.
      </p>
    )

  return (
    <AuthProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <Routes>
          <Route path="/" element={<Catalogo />} />
          <Route path="/login" element={<Login />} />

          <Route element={<RequireRol roles={['admin', 'caja', 'repartidor']} />}>
            <Route element={<Layout />}>
              <Route element={<RequireRol roles={['admin']} />}>
                <Route path="/admin/productos" element={<Productos />} />
                <Route path="/admin/repartos" element={<Repartos />} />
                <Route path="/admin/usuarios" element={<Usuarios />} />
                <Route path="/admin/cobros" element={<Cobros />} />
              </Route>
              <Route element={<RequireRol roles={['super_admin']} />}>
                <Route path="/admin/backups" element={<Backups />} />
              </Route>
              <Route element={<RequireRol roles={['admin', 'caja']} />}>
                <Route path="/admin/clientes" element={<Clientes />} />
                <Route path="/caja" element={<Caja />} />
                <Route path="/pedidos" element={<Pedidos />} />
              </Route>
              <Route element={<RequireRol roles={['repartidor']} />}>
                <Route path="/repartidor" element={<MisPedidos />} />
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
