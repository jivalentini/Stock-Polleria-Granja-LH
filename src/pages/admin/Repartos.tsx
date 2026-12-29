import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import type { Localidad, Reparto } from '../../lib/tipos'

type Borrador = Pick<Reparto, 'nombre' | 'zona' | 'mp_caja_id' | 'activo'>
const VACIO: Borrador = { nombre: '', zona: '', mp_caja_id: '', activo: true }

export default function Repartos() {
  const [repartos, setRepartos] = useState<Reparto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editando, setEditando] = useState<{ id: number | null; datos: Borrador } | null>(null)

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('repartos').select('*').order('nombre')
    if (error) setError(mensajeError(error))
    else setRepartos(data as Reparto[])
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    if (!editando) return
    setError(null)
    // Solo las columnas editables: la base rechaza el update si se manda el id.
    const { nombre, zona, mp_caja_id, activo } = editando.datos
    const d = { nombre: nombre.trim(), zona: zona?.trim() || null, mp_caja_id: mp_caja_id?.trim() || null, activo }
    const { error } = editando.id
      ? await supabase.from('repartos').update(d).eq('id', editando.id)
      : await supabase.from('repartos').insert(d)
    if (error) return setError(error.code === '23505' ? 'Ya existe un reparto con ese nombre.' : mensajeError(error))
    setEditando(null)
    cargar()
  }

  const abrir = (id: number | null, datos: Borrador) => {
    setError(null)
    setEditando({ id, datos })
  }
  const cerrar = () => {
    setError(null)
    setEditando(null)
  }
  const set = (c: Partial<Borrador>) => editando && setEditando({ ...editando, datos: { ...editando.datos, ...c } })

  return (
    <section>
      <div className="encabezado">
        <h1>Repartos</h1>
        <button onClick={() => abrir(null, VACIO)}>+ Nuevo reparto</button>
      </div>
      {error && !editando && <p className="error">{error}</p>}
      <table>
        <thead><tr><th>Reparto</th><th>Zona</th><th>Caja Mercado Pago</th><th></th></tr></thead>
        <tbody>
          {repartos.map((r) => (
            <tr key={r.id} className={r.activo ? '' : 'inactivo'}>
              <td>{r.nombre}</td><td>{r.zona}</td><td>{r.mp_caja_id ?? '—'}</td>
              <td className="acciones"><button className="secundario" onClick={() => abrir(r.id, r)}>Editar</button></td>
            </tr>
          ))}
          {repartos.length === 0 && <tr><td colSpan={4} className="vacio">Todavía no cargaste repartos.</td></tr>}
        </tbody>
      </table>

      {editando && (
        <div className="modal" onClick={cerrar}>
          <form className="tarjeta" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
            <h2>{editando.id ? 'Editar reparto' : 'Nuevo reparto'}</h2>
            <label>Nombre<input required value={editando.datos.nombre} onChange={(e) => set({ nombre: e.target.value })} /></label>
            <label>Zona que cubre (opcional, solo descriptiva)<input value={editando.datos.zona ?? ''} onChange={(e) => set({ zona: e.target.value })} /></label>
            <label>Caja / QR de Mercado Pago (opcional)<input value={editando.datos.mp_caja_id ?? ''} onChange={(e) => set({ mp_caja_id: e.target.value })} /></label>
            <label className="check"><input type="checkbox" checked={editando.datos.activo} onChange={(e) => set({ activo: e.target.checked })} /> Activo</label>
            {error && <p className="error">{error}</p>}
            <div className="acciones">
              <button type="button" className="secundario" onClick={cerrar}>Cancelar</button>
              <button type="submit">Guardar</button>
            </div>
          </form>
        </div>
      )}

      <Localidades repartos={repartos} />
    </section>
  )
}

// Localidades que se ofrecen en la página pública. Si tienen reparto, los encargos entran asignados a ese reparto.
function Localidades({ repartos }: { repartos: Reparto[] }) {
  const [lista, setLista] = useState<Localidad[]>([])
  const [nueva, setNueva] = useState('')
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('localidades').select('*').order('orden').order('nombre')
    if (error) setError(mensajeError(error))
    else setLista(data as Localidad[])
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function actualizar(id: number, cambio: Partial<Localidad>) {
    const { error } = await supabase.from('localidades').update(cambio).eq('id', id)
    if (error) setError(mensajeError(error))
    cargar()
  }

  async function agregar(e: FormEvent) {
    e.preventDefault()
    const orden = lista.reduce((m, l) => Math.max(m, l.orden), 0) + 1
    const { error } = await supabase.from('localidades').insert({ nombre: nueva.trim(), orden })
    if (error) return setError(error.code === '23505' ? 'Esa localidad ya existe.' : mensajeError(error))
    setNueva('')
    cargar()
  }

  return (
    <>
      <h2>Localidades de entrega</h2>
      <p className="ayuda">Son las que puede elegir el cliente en la página de encargos. Si le asignás un reparto, los encargos de esa localidad le llegan directo a ese reparto; si no, los asignás vos.</p>
      {error && <p className="error">{error}</p>}
      <table>
        <thead><tr><th>Localidad</th><th>Reparto automático</th><th>En la web</th></tr></thead>
        <tbody>
          {lista.map((l) => (
            <tr key={l.id} className={l.activo ? '' : 'inactivo'}>
              <td>{l.nombre}</td>
              <td>
                <select value={l.reparto_id ?? ''} onChange={(e) => actualizar(l.id, { reparto_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Lo asigna el local</option>
                  {repartos.filter((r) => r.activo).map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                </select>
              </td>
              <td>
                <label className="check">
                  <input type="checkbox" checked={l.activo} onChange={(e) => actualizar(l.id, { activo: e.target.checked })} /> {l.activo ? 'Sí' : 'No'}
                </label>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="fila" onSubmit={agregar} style={{ marginTop: '0.75rem' }}>
        <label>Nueva localidad<input required value={nueva} onChange={(e) => setNueva(e.target.value)} /></label>
        <button type="submit">Agregar</button>
      </form>
    </>
  )
}
