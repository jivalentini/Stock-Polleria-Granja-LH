import { useEffect, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { supabase, mensajeError } from '../lib/supabase'
import { formatoCantidad, formatoPesos } from '../lib/formato'
import { MEDIO_ETIQUETA } from '../lib/pedidos'
import { fechaHora } from '../lib/caja'
import type { DatosTicket, MedioPago, Unidad } from '../lib/tipos'

interface VentaTicket {
  id: number
  created_at: string
  total: number
  anulada: boolean
  clientes: { nombre: string; apellido: string } | null
  venta_items: { id: number; cantidad: number; precio_unitario: number; subtotal: number; productos: { nombre: string; unidad: Unidad } | null }[]
  venta_pagos: { medio_pago: MedioPago; monto: number }[]
}

/**
 * Impresión del ticket (no fiscal) de una venta ya guardada, en papel de 80 mm.
 * Los importes salen de la base. Hay que renderizar `ticket` en la pantalla que lo usa.
 */
export function useTicket() {
  const [datos, setDatos] = useState<{ venta: VentaTicket; local: DatosTicket } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [preparando, setPreparando] = useState(false)
  const hoja = useRef<HTMLDivElement>(null)

  async function imprimir(ventaId: number) {
    setError(null); setPreparando(true)
    const [venta, local] = await Promise.all([
      supabase.from('ventas_local')
        .select('id, created_at, total, anulada, clientes(nombre, apellido), ' +
          'venta_items(id, cantidad, precio_unitario, subtotal, productos(nombre, unidad)), venta_pagos(medio_pago, monto)')
        .eq('id', ventaId).single(),
      supabase.from('configuracion').select('nombre_local, direccion, telefono, cuit, ticket_encabezado, ticket_pie').eq('id', 1).single(),
    ])
    setPreparando(false)
    const fallo = venta.error ?? local.error
    if (fallo) return setError(`No se pudo preparar el ticket: ${mensajeError(fallo)}`)
    const v = venta.data as unknown as VentaTicket
    if (v.anulada) return setError('Esa venta está anulada: no se imprime el ticket.')
    setDatos({ venta: v, local: local.data as DatosTicket })
  }

  useEffect(() => {
    if (!datos || !hoja.current) return
    // El largo de la hoja se ajusta al ticket, así la impresora no saca papel de más
    const largo = Math.ceil((hoja.current.offsetHeight * 25.4) / 96) + 2
    const estilo = document.createElement('style')
    estilo.textContent = `@page { size: 80mm ${Math.max(largo, 81)}mm; margin: 0; }`
    document.head.append(estilo)
    const terminar = () => setDatos(null)
    window.addEventListener('afterprint', terminar)
    window.print()
    return () => {
      window.removeEventListener('afterprint', terminar)
      estilo.remove()
    }
  }, [datos])

  const ticket = datos && createPortal(<Hoja ref={hoja} venta={datos.venta} local={datos.local} />, document.body)
  return { imprimir, ticket, error, preparando }
}

function Hoja({ venta, local, ref }: { venta: VentaTicket; local: DatosTicket; ref: Ref<HTMLDivElement> }) {
  return (
    <div className="ticket" ref={ref} aria-hidden="true">
      <header>
        <strong>{local.nombre_local}</strong>
        {local.direccion && <span>{local.direccion}</span>}
        {local.telefono && <span>Tel. {local.telefono}</span>}
        {local.cuit && <span>CUIT {local.cuit}</span>}
        {local.ticket_encabezado && <span>{local.ticket_encabezado}</span>}
      </header>
      <p className="renglon"><span>Venta #{venta.id}</span><span>{fechaHora(venta.created_at)}</span></p>
      {venta.clientes && <p>Cliente: {venta.clientes.nombre} {venta.clientes.apellido}</p>}
      <ul>
        {[...venta.venta_items].sort((a, b) => a.id - b.id).map((i) => (
          <li key={i.id}>
            <span>{i.productos?.nombre ?? 'Producto'}</span>
            <p className="renglon">
              <span>{formatoCantidad(i.cantidad, i.productos?.unidad)} × {formatoPesos(i.precio_unitario)}</span>
              <span>{formatoPesos(i.subtotal)}</span>
            </p>
          </li>
        ))}
      </ul>
      <p className="renglon total"><span>TOTAL</span><span>{formatoPesos(venta.total)}</span></p>
      {venta.venta_pagos.map((p) => (
        <p key={p.medio_pago} className="renglon"><span>{MEDIO_ETIQUETA[p.medio_pago]}</span><span>{formatoPesos(p.monto)}</span></p>
      ))}
      <footer>
        {local.ticket_pie && <span>{local.ticket_pie}</span>}
        <small>Documento no válido como factura</small>
      </footer>
    </div>
  )
}
