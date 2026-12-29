import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { escucharPedidos, SELECT_PEDIDO, type Pedido } from '../../lib/pedidos'
import type { EstadoPedido, Reparto } from '../../lib/tipos'
import TarjetaPedido, { EntregarPedido } from '../../components/TarjetaPedido'
import NuevoPedido from '../../components/NuevoPedido'

type Vista = 'activos' | 'entregados' | 'cancelados'
const ESTADOS: Record<Vista, EstadoPedido[]> = {
  activos: ['pendiente', 'preparado', 'en_reparto'],
  entregados: ['entregado'],
  cancelados: ['cancelado'],
}

export default function Pedidos() {
  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const [repartos, setRepartos] = useState<Reparto[]>([])
  const [vista, setVista] = useState<Vista>('activos')
  const [filtroReparto, setFiltroReparto] = useState<string>('todos')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<number | null>(null)
  const [cancelando, setCancelando] = useState<{ id: number; motivo: string } | null>(null)
  const [nuevo, setNuevo] = useState(false)

  // Si dos cargas se cruzan, vale solo la última pedida: una respuesta vieja no puede tapar un pedido nuevo.
  const ultima = useRef(0)
  const cargar = useCallback(async () => {
    const esta = ++ultima.current
    let q = supabase.from('pedidos').select(SELECT_PEDIDO).in('estado', ESTADOS[vista])
    q = vista === 'activos' ? q.order('created_at', { ascending: true }) : q.order('created_at', { ascending: false }).limit(100)
    const [p, r] = await Promise.all([q, supabase.from('repartos').select('*').order('nombre')])
    if (esta !== ultima.current) return
    if (p.error) setError(mensajeError(p.error))
    else setPedidos(p.data as unknown as Pedido[])
    if (r.data) setRepartos(r.data as Reparto[])
  }, [vista])

  useEffect(() => {
    cargar()
    return escucharPedidos('pedidos-local', cargar)
  }, [cargar])

  async function ejecutar(id: number, fn: string, args: Record<string, unknown>) {
    setOcupado(id)
    setError(null)
    const { error } = await supabase.rpc(fn, args)
    setOcupado(null)
    if (error) setError(`Pedido #${id}: ${mensajeError(error)}`)
    cargar()
  }

  const nombreReparto = (id: number | null) => (id ? repartos.find((r) => r.id === id)?.nombre ?? '' : 'Sin reparto')
  const visibles = pedidos.filter((p) =>
    filtroReparto === 'todos' ? true : filtroReparto === 'sin' ? p.reparto_id === null : p.reparto_id === Number(filtroReparto),
  )
  const sinAsignar = pedidos.filter((p) => vista === 'activos' && p.reparto_id === null).length

  return (
    <section>
      <div className="encabezado">
        <h1>Pedidos</h1>
        <button onClick={() => setNuevo(true)}>+ Nuevo pedido</button>
      </div>

      <div className="fila">
        <div className="pestanas">
          {(['activos', 'entregados', 'cancelados'] as Vista[]).map((v) => (
            <button key={v} className={vista === v ? '' : 'secundario'} onClick={() => setVista(v)}>
              {v === 'activos' ? 'En curso' : v === 'entregados' ? 'Entregados' : 'Cancelados'}
            </button>
          ))}
        </div>
        <label className="filtro">
          <select value={filtroReparto} onChange={(e) => setFiltroReparto(e.target.value)}>
            <option value="todos">Todos los repartos</option>
            <option value="sin">Sin reparto asignado</option>
            {repartos.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          </select>
        </label>
      </div>
      {sinAsignar > 0 && <p className="aviso">Hay {sinAsignar} {sinAsignar === 1 ? 'pedido' : 'pedidos'} sin reparto asignado.</p>}
      {error && <p className="error">{error}</p>}

      <div className="lista-pedidos">
        {visibles.map((p) => {
          const abierto = p.estado === 'pendiente' || p.estado === 'preparado'
          return (
            <TarjetaPedido key={p.id} pedido={p} reparto={nombreReparto(p.reparto_id)}>
              {abierto && (
                <select value={p.reparto_id ?? ''} disabled={ocupado === p.id}
                  onChange={(e) => e.target.value && ejecutar(p.id, 'asignar_reparto', { p_pedido_id: p.id, p_reparto_id: Number(e.target.value) })}>
                  <option value="">Asignar reparto…</option>
                  {repartos.filter((r) => r.activo).map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                </select>
              )}
              {(abierto || p.estado === 'en_reparto') && (
                <select value={p.estado} disabled={ocupado === p.id} aria-label="Estado"
                  onChange={(e) => ejecutar(p.id, 'cambiar_estado_pedido', { p_pedido_id: p.id, p_estado: e.target.value })}>
                  <option value="pendiente">Pendiente</option>
                  <option value="preparado">Preparado</option>
                  <option value="en_reparto" disabled={!p.reparto_id}>En reparto{!p.reparto_id ? ' (asigná reparto)' : ''}</option>
                </select>
              )}
              {(abierto || p.estado === 'en_reparto') && (
                <EntregarPedido deshabilitado={ocupado === p.id}
                  onEntregar={(medio) => ejecutar(p.id, 'marcar_entregado', { p_pedido_id: p.id, p_medio_pago: medio })} />
              )}
              {(abierto || p.estado === 'en_reparto') && (
                cancelando?.id === p.id ? (
                  <form className="entregar" onSubmit={(e) => {
                    e.preventDefault()
                    ejecutar(p.id, 'cancelar_pedido', { p_pedido_id: p.id, p_motivo: cancelando.motivo })
                    setCancelando(null)
                  }}>
                    <input autoFocus placeholder="Motivo (opcional)" value={cancelando.motivo}
                      onChange={(e) => setCancelando({ id: p.id, motivo: e.target.value })} />
                    <button type="submit" className="peligro">Confirmar cancelación</button>
                    <button type="button" className="secundario" onClick={() => setCancelando(null)}>Volver</button>
                  </form>
                ) : (
                  <button className="secundario" onClick={() => setCancelando({ id: p.id, motivo: '' })}>Cancelar pedido</button>
                )
              )}
            </TarjetaPedido>
          )
        })}
        {visibles.length === 0 && <p className="vacio">No hay pedidos{vista === 'activos' ? ' en curso' : ''}.</p>}
      </div>
      <p className="ayuda">Cancelar un pedido devuelve su mercadería al stock. La lista se actualiza sola cuando entra un encargo.</p>

      {nuevo && <NuevoPedido onCerrar={() => setNuevo(false)} onCreado={() => { setNuevo(false); setVista('activos'); cargar() }} />}
    </section>
  )
}
