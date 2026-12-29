import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoPesos } from '../../lib/formato'
import CuentaCliente from '../../components/CuentaCliente'
import type { Cliente, Localidad, Reparto } from '../../lib/tipos'

type Borrador = Pick<Cliente, 'nombre' | 'apellido' | 'telefono' | 'direccion' | 'localidad_id' | 'reparto_id' | 'notas' | 'activo'>
const VACIO: Borrador = { nombre: '', apellido: '', telefono: '', direccion: '', localidad_id: null, reparto_id: null, notas: '', activo: true }

export default function Clientes() {
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [repartos, setRepartos] = useState<Reparto[]>([])
  const [localidades, setLocalidades] = useState<Localidad[]>([])
  const [filtro, setFiltro] = useState('')
  const [soloDeudores, setSoloDeudores] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editando, setEditando] = useState<{ id: number | null; datos: Borrador } | null>(null)
  const [cuenta, setCuenta] = useState<Cliente | null>(null)

  const cargar = useCallback(async () => {
    const [c, r, l] = await Promise.all([
      supabase.from('clientes').select('*').order('apellido').order('nombre'),
      supabase.from('repartos').select('*').order('nombre'),
      supabase.from('localidades').select('*').order('orden').order('nombre'),
    ])
    if (l.data) setLocalidades(l.data as Localidad[])
    if (c.error) setError(mensajeError(c.error))
    else setClientes(c.data as Cliente[])
    if (r.data) setRepartos(r.data as Reparto[])
  }, [])

  useEffect(() => {
    cargar()
  }, [cargar])

  async function guardar(e: FormEvent) {
    e.preventDefault()
    if (!editando) return
    setError(null)
    const d = editando.datos
    const datos = {
      nombre: d.nombre,
      apellido: d.apellido,
      localidad_id: d.localidad_id,
      reparto_id: d.reparto_id,
      activo: d.activo,
      telefono: d.telefono ? d.telefono.replace(/\D/g, '') : null,
      direccion: d.direccion || null,
      notas: d.notas || null,
    }
    const { error } = editando.id
      ? await supabase.from('clientes').update(datos).eq('id', editando.id)
      : await supabase.from('clientes').insert(datos)
    if (error) return setError(mensajeError(error))
    setEditando(null)
    cargar()
  }

  const nombreReparto = (id: number | null) => repartos.find((r) => r.id === id)?.nombre ?? '—'
  const nombreLocalidad = (id: number | null) => localidades.find((l) => l.id === id)?.nombre
  const q = filtro.toLowerCase()
  const visibles = clientes.filter(
    (c) =>
      (!soloDeudores || Number(c.saldo) > 0) &&
      `${c.nombre} ${c.apellido} ${c.telefono ?? ''} ${c.direccion ?? ''}`.toLowerCase().includes(q),
  )
  const set = (cambio: Partial<Borrador>) => editando && setEditando({ ...editando, datos: { ...editando.datos, ...cambio } })

  return (
    <section>
      <div className="encabezado">
        <h1>Clientes</h1>
        <button onClick={() => setEditando({ id: null, datos: VACIO })}>+ Nuevo cliente</button>
      </div>
      <div className="fila">
        <input placeholder="Buscar por nombre, teléfono o dirección…" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
        <label className="check">
          <input type="checkbox" checked={soloDeudores} onChange={(e) => setSoloDeudores(e.target.checked)} /> Solo con deuda
        </label>
      </div>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr><th>Cliente</th><th>Teléfono</th><th>Dirección</th><th>Reparto</th><th>Debe</th><th></th></tr>
        </thead>
        <tbody>
          {visibles.map((c) => (
            <tr key={c.id} className={c.activo ? '' : 'inactivo'}>
              <td>{c.apellido}, {c.nombre}</td>
              <td>{c.telefono}</td>
              <td>{c.direccion}{c.localidad_id && <span className="ayuda"> · {nombreLocalidad(c.localidad_id)}</span>}</td>
              <td>{nombreReparto(c.reparto_id)}</td>
              <td className={Number(c.saldo) > 0 ? 'negativo' : ''}>{formatoPesos(c.saldo)}</td>
              <td className="acciones">
                <button className="secundario" onClick={() => setCuenta(c)}>Cuenta</button>
                <button className="secundario" onClick={() => setEditando({ id: c.id, datos: { nombre: c.nombre, apellido: c.apellido, telefono: c.telefono, direccion: c.direccion, localidad_id: c.localidad_id, reparto_id: c.reparto_id, notas: c.notas, activo: c.activo } })}>Editar</button>
              </td>
            </tr>
          ))}
          {visibles.length === 0 && <tr><td colSpan={6} className="vacio">No hay clientes.</td></tr>}
        </tbody>
      </table>

      {cuenta && <CuentaCliente cliente={cuenta} onCerrar={() => setCuenta(null)} onCambio={cargar} />}

      {editando && (
        <div className="modal" onClick={() => setEditando(null)}>
          <form className="tarjeta" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
            <h2>{editando.id ? 'Editar cliente' : 'Nuevo cliente'}</h2>
            <div className="fila">
              <label>Nombre<input required value={editando.datos.nombre} onChange={(e) => set({ nombre: e.target.value })} /></label>
              <label>Apellido<input value={editando.datos.apellido} onChange={(e) => set({ apellido: e.target.value })} /></label>
            </div>
            <label>Teléfono<input inputMode="tel" value={editando.datos.telefono ?? ''} onChange={(e) => set({ telefono: e.target.value })} /></label>
            <div className="fila">
              <label>Dirección<input value={editando.datos.direccion ?? ''} onChange={(e) => set({ direccion: e.target.value })} /></label>
              <label>Localidad
                <select value={editando.datos.localidad_id ?? ''} onChange={(e) => set({ localidad_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">—</option>
                  {localidades.filter((l) => l.activo || l.id === editando.datos.localidad_id).map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}
                </select>
              </label>
            </div>
            <label>Reparto
              <select value={editando.datos.reparto_id ?? ''} onChange={(e) => set({ reparto_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Sin reparto (compra en el local)</option>
                {repartos.filter((r) => r.activo).map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
            </label>
            <label>Notas<input value={editando.datos.notas ?? ''} onChange={(e) => set({ notas: e.target.value })} /></label>
            <label className="check">
              <input type="checkbox" checked={editando.datos.activo} onChange={(e) => set({ activo: e.target.checked })} /> Activo
            </label>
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
