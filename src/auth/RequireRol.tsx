import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from './AuthProvider'
import { esAdmin, type Rol } from '../lib/tipos'

export const INICIO_POR_ROL: Record<Rol, string> = {
  super_admin: '/pedidos',
  admin: '/pedidos',
  caja: '/caja',
  repartidor: '/repartidor',
}

/** Deja pasar solo a usuarios logueados con alguno de los roles indicados. Donde entra un admin, entra el super administrador. */
export function RequireRol({ roles }: { roles: Rol[] }) {
  const { session, perfil, cargando, salir } = useAuth()

  if (cargando) return <p className="centrado">Cargando…</p>
  if (!session) return <Navigate to="/login" replace />
  if (!perfil)
    return (
      <div className="centrado">
        <p>Tu usuario todavía no tiene un rol asignado. Pedile al administrador que te habilite.</p>
        <button onClick={salir}>Salir</button>
      </div>
    )
  const permitido = roles.includes(perfil.rol) || (esAdmin(perfil.rol) && roles.includes('admin'))
  if (!permitido) return <Navigate to={INICIO_POR_ROL[perfil.rol]} replace />
  return <Outlet />
}
