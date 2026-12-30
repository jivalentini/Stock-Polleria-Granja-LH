import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { ROL_ETIQUETA, type Rol } from '../lib/tipos'

type Opcion = { a: string; texto: string }

const MENU_ADMIN: Opcion[] = [
  { a: '/pedidos', texto: 'Pedidos' },
  { a: '/caja', texto: 'Caja' },
  { a: '/admin/cobros', texto: 'Cobros por reparto' },
  { a: '/admin/productos', texto: 'Productos y stock' },
  { a: '/admin/clientes', texto: 'Clientes' },
  { a: '/admin/repartos', texto: 'Repartos y localidades' },
  { a: '/admin/usuarios', texto: 'Usuarios' },
]

const MENU: Record<Rol, Opcion[]> = {
  super_admin: [...MENU_ADMIN, { a: '/admin/backups', texto: 'Backups' }],
  admin: MENU_ADMIN,
  caja: [{ a: '/pedidos', texto: 'Pedidos' }, { a: '/caja', texto: 'Caja' }, { a: '/admin/clientes', texto: 'Clientes' }],
  repartidor: [{ a: '/repartidor', texto: 'Mis pedidos' }],
}

export default function Layout() {
  const { perfil, salir } = useAuth()
  if (!perfil) return null
  return (
    <div className="app">
      <header className="barra">
        <nav>
          {MENU[perfil.rol].map((m) => (
            <NavLink key={m.a} to={m.a}>{m.texto}</NavLink>
          ))}
        </nav>
        <div className="usuario">
          {perfil.rol !== 'repartidor' && <EnlacePublico />}
          <span>{perfil.nombre} · {ROL_ETIQUETA[perfil.rol]}</span>
          <button className="secundario" onClick={salir}>Salir</button>
        </div>
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  )
}

/** Abre o copia el enlace de la página pública de encargos para compartir. */
function EnlacePublico() {
  const [copiado, setCopiado] = useState(false)
  const url = `${window.location.origin}${import.meta.env.BASE_URL}`
  async function copiar() {
    try {
      await navigator.clipboard.writeText(url)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 2000)
    } catch {
      setCopiado(false)
    }
  }
  return (
    <span className="enlace-publico">
      <a href={url} target="_blank" rel="noreferrer">Página de encargos ↗</a>
      <button className="secundario" onClick={copiar}>{copiado ? '¡Copiado!' : 'Copiar enlace'}</button>
    </span>
  )
}
