import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoPesos } from '../../lib/formato'
import { escucharPedidos, MEDIO_ETIQUETA, SELECT_PEDIDO, type Pedido } from '../../lib/pedidos'
import type { MedioPago } from '../../lib/tipos'
import TarjetaPedido, { EntregarPedido } from '../../components/TarjetaPedido'

// RLS hace que el repartidor reciba solo los pedidos de su reparto.
export default function MisPedidos() {
  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const [hechos, setHechos] = useState<Pedido[]>([])
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<number | null>(null)

  // Si dos cargas se cruzan, vale solo la última pedida: una respuesta vieja no puede tapar un pedido nuevo.
  const ultima = useRef(0)
  const cargar = useCallback(async () => {
    const esta = ++ultima.current
    const hoy = new Date()
    hoy.setHours(0, 0, 0, 0)
    const [a, h] = await Promise.all([
      supabase.from('pedidos').select(SELECT_PEDIDO).in('estado', ['pendiente', 'preparado', 'en_reparto']).order('created_at'),
      supabase.from('pedidos').select(SELECT_PEDIDO).eq('estado', 'entregado').gte('entregado_at', hoy.toISOString()).order('entregado_at', { ascending: false }),
    ])
    if (esta !== ultima.current) return
    if (a.error) setError(mensajeError(a.error))
    else setPedidos(a.data as unknown as Pedido[])
    if (h.data) setHechos(h.data as unknown as Pedido[])
  }, [])

  useEffect(() => {
    cargar()
    return escucharPedidos('pedidos-repartidor', cargar)
  }, [cargar])

  async function ejecutar(id: number, fn: string, args: Record<string, unknown>) {
    setOcupado(id)
    setError(null)
    const { error } = await supabase.rpc(fn, args)
    setOcupado(null)
    if (error) setError(`Pedido #${id}: ${mensajeError(error)}`)
    cargar()
  }

  const cobros = hechos.reduce<Partial<Record<MedioPago, number>>>((acc, p) => {
    if (p.medio_pago) acc[p.medio_pago] = (acc[p.medio_pago] ?? 0) + Number(p.total)
    return acc
  }, {})

  return (
    <section>
      <h1>Mis pedidos</h1>
      {error && <p className="error">{error}</p>}

      <div className="lista-pedidos">
        {pedidos.map((p) => (
          <TarjetaPedido key={p.id} pedido={p}>
            {p.estado !== 'en_reparto' && (
              <button className="secundario" disabled={ocupado === p.id}
                onClick={() => ejecutar(p.id, 'cambiar_estado_pedido', { p_pedido_id: p.id, p_estado: 'en_reparto' })}>Lo llevo</button>
            )}
            <EntregarPedido deshabilitado={ocupado === p.id}
              onEntregar={(medio) => ejecutar(p.id, 'marcar_entregado', { p_pedido_id: p.id, p_medio_pago: medio })} />
          </TarjetaPedido>
        ))}
        {pedidos.length === 0 && <p className="vacio">No tenés pedidos pendientes. Te aparecen acá apenas se asignan.</p>}
      </div>

      <h2>Entregados hoy ({hechos.length})</h2>
      {hechos.length > 0 && (
        <p>
          {Object.entries(cobros).map(([m, t]) => `${MEDIO_ETIQUETA[m as MedioPago]}: ${formatoPesos(t)}`).join(' · ')}
        </p>
      )}
      <div className="lista-pedidos">
        {hechos.map((p) => <TarjetaPedido key={p.id} pedido={p} />)}
      </div>
    </section>
  )
}
