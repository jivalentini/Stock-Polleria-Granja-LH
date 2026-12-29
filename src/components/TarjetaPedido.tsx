import type { ReactNode } from 'react'
import { formatoCantidad, formatoPesos } from '../lib/formato'
import { ESTADO_ETIQUETA, MEDIO_ETIQUETA, linkMapa, linkWhatsApp, otraCuenta, type Pedido } from '../lib/pedidos'

/** Datos de un pedido: cliente, entrega, productos y total. Las acciones van como children. */
export default function TarjetaPedido({ pedido: p, reparto, children }: { pedido: Pedido; reparto?: string; children?: ReactNode }) {
  const wa = linkWhatsApp(p.entrega_telefono)
  const cuenta = otraCuenta(p)
  const mapa = linkMapa(p.entrega_direccion, p.entrega_localidad)
  return (
    <article className={`pedido estado-${p.estado}`}>
      <header>
        <strong>#{p.id}</strong>
        <span className={`etiqueta ${p.estado}`}>{ESTADO_ETIQUETA[p.estado]}</span>
        {p.origen === 'web' && <span className="etiqueta web">Web</span>}
        {reparto !== undefined && <span className="ayuda">{reparto}</span>}
        <span className="ayuda derecha-auto">{new Date(p.created_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}</span>
      </header>

      <div className="cliente">
        <strong>{p.entrega_nombre}</strong>
        {cuenta && <span className="nota">⚠️ Está en la cuenta de {cuenta} (mismo teléfono). Revisalo antes de fiar.</span>}
        {p.entrega_telefono && (
          <span>
            {p.entrega_telefono}
            {wa && <> · <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a></>}
          </span>
        )}
        {p.entrega_direccion && (
          <span>
            {p.entrega_direccion}{p.entrega_localidad && `, ${p.entrega_localidad}`}
            {mapa && <> · <a href={mapa} target="_blank" rel="noreferrer">Mapa</a></>}
          </span>
        )}
        {p.notas && <span className="nota">📝 {p.notas}</span>}
      </div>

      <table className="compacta items">
        <tbody>
          {p.pedido_items.map((i) => (
            <tr key={i.id}>
              <td>{i.productos?.nombre}</td>
              <td>{formatoCantidad(i.cantidad, i.productos?.unidad)}</td>
              <td className="derecha">{formatoPesos(i.subtotal)}</td>
            </tr>
          ))}
          <tr className="total">
            <td colSpan={2}>Total</td>
            <td className="derecha">{formatoPesos(p.total)}</td>
          </tr>
        </tbody>
      </table>

      {p.estado === 'entregado' && p.medio_pago && (
        <p className="ayuda">Cobro: {MEDIO_ETIQUETA[p.medio_pago]}{p.entregado_at && ` · ${new Date(p.entregado_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}`}</p>
      )}
      {p.estado === 'cancelado' && p.cancelado_motivo && <p className="ayuda">Motivo: {p.cancelado_motivo}</p>}

      {children && <footer>{children}</footer>}
    </article>
  )
}

/** Botón + selector de medio de pago para marcar entregado. */
export function EntregarPedido({ onEntregar, deshabilitado }: { onEntregar: (medio: string) => void; deshabilitado?: boolean }) {
  return (
    <form
      className="entregar"
      onSubmit={(e) => {
        e.preventDefault()
        const medio = new FormData(e.currentTarget).get('medio') as string
        onEntregar(medio)
      }}
    >
      <select name="medio" required defaultValue="">
        <option value="" disabled>¿Cómo pagó?</option>
        {Object.entries(MEDIO_ETIQUETA).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      <button type="submit" disabled={deshabilitado}>Entregado</button>
    </form>
  )
}
