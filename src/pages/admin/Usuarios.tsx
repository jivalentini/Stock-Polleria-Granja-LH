import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { ROL_ETIQUETA, type Perfil, type Reparto, type Rol } from '../../lib/tipos'

interface SinPerfil { id: string; email: string; created_at: string }
type Borrador = { id: string; email?: string; nombre: string; rol: Rol; reparto_id: number | null; activo: boolean; nuevo: boolean }

export default function Usuarios() {
  const { perfil: yo } = useAuth()
  const [perfiles, setPerfiles] = useState<Perfil[]>([])
  const [pendientes, setPendientes] = useState<SinPerfil[]>([])
  const [repartos, setRepartos] = useState<Reparto[]>([])
  const [editando, setEditando] = useState<Borrador | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const [p, s, r] = await Promise.all([
      supabase.from('perfiles').select('*').order('rol').order('nombre'),
      supabase.rpc('usuarios_sin_perfil'),
      supabase.from('repartos').select('*').eq('activo', true).order('nombre'),
    ])
    if (p.error) setError(mensajeError(p.error))
    setPerfiles((p.data ?? []) as Perfil[])
    setPendientes((s.data ?? []) as SinPerfil[])
    setRepartos((r.data ?? []) as Reparto[])
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    if (!editando) return
    setError(null)
    const datos = {
      nombre: editando.nombre,
      rol: editando.rol,
      reparto_id: editando.rol === 'repartidor' ? editando.reparto_id : null,
      activo: editando.activo,
    }
    const { error } = editando.nuevo
      ? await supabase.from('perfiles').insert({ id: editando.id, ...datos })
      : await supabase.from('perfiles').update(datos).eq('id', editando.id)
    if (error) return setError(error.message.includes('repartidor_con_reparto') ? 'Elegí el reparto del repartidor.' : mensajeError(error))
    setEditando(null)
    cargar()
  }

  // El rol super_admin no se asigna desde la app; solo él edita su propio usuario (la base también lo controla)
  const rolesAsignables = (Object.keys(ROL_ETIQUETA) as Rol[]).filter((r) => r !== 'super_admin' || editando?.rol === 'super_admin')
  const nombreReparto = (id: number | null) => repartos.find((r) => r.id === id)?.nombre ?? '—'

  return (
    <section>
      <h1>Usuarios</h1>
      <p className="ayuda">
        Para dar de alta a alguien: creá el usuario en Supabase → Authentication → Users (email y contraseña).
        Después aparece abajo en “Sin rol asignado” y le das el rol acá.
      </p>
      {error && <p className="error">{error}</p>}

      {pendientes.length > 0 && (
        <>
          <h2>Sin rol asignado</h2>
          <table>
            <tbody>
              {pendientes.map((u) => (
                <tr key={u.id}>
                  <td>{u.email}</td>
                  <td className="acciones">
                    <button onClick={() => setEditando({ id: u.id, email: u.email, nombre: '', rol: 'caja', reparto_id: null, activo: true, nuevo: true })}>
                      Asignar rol
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>Con acceso</h2>
      <table>
        <thead><tr><th>Nombre</th><th>Rol</th><th>Reparto</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          {perfiles.map((p) => (
            <tr key={p.id} className={p.activo ? '' : 'inactivo'}>
              <td>{p.nombre}</td>
              <td>{ROL_ETIQUETA[p.rol]}</td>
              <td>{p.rol === 'repartidor' ? nombreReparto(p.reparto_id) : '—'}</td>
              <td>{p.activo ? 'Activo' : 'Sin acceso'}</td>
              <td className="acciones">
                {(p.rol !== 'super_admin' || p.id === yo?.id) && (
                  <button className="secundario" onClick={() => setEditando({ ...p, nuevo: false })}>Editar</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {editando && (
        <div className="modal" onClick={() => setEditando(null)}>
          <form className="tarjeta" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
            <h2>{editando.nuevo ? `Dar acceso a ${editando.email}` : 'Editar usuario'}</h2>
            <label>Nombre<input required value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} /></label>
            <label>Rol
              <select value={editando.rol} disabled={editando.id === yo?.id}
                onChange={(e) => setEditando({ ...editando, rol: e.target.value as Rol })}>
                {rolesAsignables.map((r) => <option key={r} value={r}>{ROL_ETIQUETA[r]}</option>)}
              </select>
            </label>
            {editando.rol === 'repartidor' && (
              <label>Reparto
                <select required value={editando.reparto_id ?? ''}
                  onChange={(e) => setEditando({ ...editando, reparto_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Elegí…</option>
                  {repartos.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                </select>
              </label>
            )}
            {editando.id !== yo?.id && (
              <label className="check">
                <input type="checkbox" checked={editando.activo} onChange={(e) => setEditando({ ...editando, activo: e.target.checked })} /> Puede ingresar
              </label>
            )}
            <div className="acciones">
              <button type="button" className="secundario" onClick={() => setEditando(null)}>Cancelar</button>
              <button type="submit">Guardar</button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
