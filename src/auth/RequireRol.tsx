import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from './AuthProvider'
import type { Rol } from '../lib/tipos'

export const INICIO_POR_ROL: Record<Rol, string> = {
  admin: '/pedidos',
  caja: '/caja',
  repartidor: '/repartidor',
}

/** Deja pasar solo a usuarios logueados con alguno de los roles indicados. */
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
  if (!roles.includes(perfil.rol)) return <Navigate to={INICIO_POR_ROL[perfil.rol]} replace />
  return <Outlet />
}
