import { useEffect, useState } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoPesos } from '../../lib/formato'
import { centavos, hora } from '../../lib/caja'
import { MEDIO_ETIQUETA } from '../../lib/pedidos'
import type { MedioPago } from '../../lib/tipos'

interface Fila {
  reparto_id: number | null
  nombre: string
  entregas: number
  efectivo: number
  mercado_pago: number
  transferencia: number
  fiado: number          // lo que todavía se debe
  fiado_pagado: number   // se fió ese día y el cliente lo pagó después
  otro: number
  total: number
}
interface Entrega { id: number; entrega_nombre: string; medio_pago: MedioPago | null; total: number; entregado_at: string }

const MONTOS = ['efectivo', 'mercado_pago', 'transferencia', 'fiado', 'fiado_pagado', 'otro', 'total'] as const
const DIA = 86_400_000
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Cordoba' })
const correr = (fecha: string, dias: number) => new Date(Date.parse(`${fecha}T00:00:00Z`) + dias * DIA).toISOString().slice(0, 10)

/** Lo que cobró cada reparto en un día. Va aparte de la caja del local. */
export default function Cobros() {
  const [fecha, setFecha] = useState(hoy)
  const [filas, setFilas] = useState<Fila[] | null>(null)
  const [abierto, setAbierto] = useState<Fila | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    setFilas(null); setAbierto(null)
    supabase.rpc('cobros_por_reparto', { p_fecha: fecha }).then(({ data, error }) => {
      if (!vigente) return
      setError(error ? mensajeError(error) : null)
      setFilas((data ?? []) as Fila[])
    })
    return () => {
      vigente = false
    }
  }, [fecha])

  const suma = (k: (typeof MONTOS)[number]) => (filas ?? []).reduce((s, f) => s + centavos(f[k]), 0) / 100

  return (
    <section>
      <h1>Cobros por reparto</h1>
      <div className="fila elegir-dia">
        <button className="secundario" onClick={() => setFecha(correr(fecha, -1))}>← Día anterior</button>
        <label>Día<input type="date" required value={fecha} max={hoy()} onChange={(e) => e.target.value && setFecha(e.target.value)} /></label>
        <button className="secundario" disabled={fecha >= hoy()} onClick={() => setFecha(correr(fecha, 1))}>Día siguiente →</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="tabla-ancha">
        <table className="completa">
          <thead><tr><th>Reparto</th><th className="derecha">Entregas</th><th className="derecha">Efectivo</th><th className="derecha">Mercado Pago</th><th className="derecha">Transferencia</th><th className="derecha">Fiado sin pagar</th><th className="derecha">Fiado ya pagado</th><th className="derecha">Otro</th><th className="derecha">Total</th><th></th></tr></thead>
          <tbody>
            {filas?.map((f) => (
              <tr key={f.reparto_id ?? 'local'}>
                <td>{f.nombre}</td>
                <td className="derecha">{f.entregas}</td>
                {MONTOS.map((k) => <td key={k} className="derecha">{k === 'total' ? <strong>{formatoPesos(f[k])}</strong> : formatoPesos(f[k])}</td>)}
                <td>{Number(f.entregas) > 0 && <button className="secundario" onClick={() => setAbierto(f)}>Ver</button>}</td>
              </tr>
            ))}
            {filas && filas.length > 1 && (
              <tr className="total">
                <td>Todos</td><td className="derecha">{filas.reduce((s, f) => s + Number(f.entregas), 0)}</td>
                {MONTOS.map((k) => <td key={k} className="derecha">{formatoPesos(suma(k))}</td>)}<td></td>
              </tr>
            )}
            {filas?.length === 0 && <tr><td colSpan={10} className="vacio">No hay repartos cargados.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="ayuda">Cuenta los pedidos por el día en que se entregaron. Esta plata no entra en la caja del local.</p>
      <p className="ayuda">Cuando un cliente paga su cuenta, el monto pasa de <strong>Fiado sin pagar</strong> a <strong>Fiado ya pagado</strong>, en el pedido que se eligió al registrar el pago. No se suma a lo que cobró el reparto al entregar.</p>
      {abierto && <Entregas fecha={fecha} fila={abierto} onCerrar={() => setAbierto(null)} />}
    </section>
  )
}

function Entregas({ fecha, fila, onCerrar }: { fecha: string; fila: Fila; onCerrar: () => void }) {
  const [lista, setLista] = useState<Entrega[] | null>(null)
  const [pendientes, setPendientes] = useState<Map<number, number>>(new Map())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // Argentina es UTC-3 todo el año
    const q = supabase.from('pedidos').select('id, entrega_nombre, medio_pago, total, entregado_at').eq('estado', 'entregado')
      .gte('entregado_at', `${fecha}T00:00:00-03:00`).lt('entregado_at', `${correr(fecha, 1)}T00:00:00-03:00`)
      .order('entregado_at')
    ;(fila.reparto_id === null ? q.is('reparto_id', null) : q.eq('reparto_id', fila.reparto_id))
      .then(({ data, error }) => (error ? setError(mensajeError(error)) : setLista(data as Entrega[])))
    supabase.rpc('fiado_pendiente_del_dia', { p_fecha: fecha }).then(({ data, error }) => {
      if (error) return setError(mensajeError(error))
      setPendientes(new Map((data as { pedido_id: number; pendiente: number }[]).map((x) => [x.pedido_id, Number(x.pendiente)])))
    })
  }, [fecha, fila.reparto_id])

  return (
    <div className="modal" onClick={onCerrar}>
      <div className="tarjeta ancha" role="dialog" aria-label={`Entregas de ${fila.nombre}`} onClick={(e) => e.stopPropagation()}>
        <div className="encabezado"><h2>{fila.nombre}</h2><button className="secundario" onClick={onCerrar}>Cerrar</button></div>
        {error && <p className="error" role="alert">{error}</p>}
        <table className="compacta completa">
          <thead><tr><th>Pedido</th><th>Cliente</th><th>Cobro</th><th className="derecha">Total</th></tr></thead>
          <tbody>
            {lista?.map((p) => (
              <tr key={p.id}>
                <td>#{p.id} <span className="ayuda">{hora(p.entregado_at)}</span></td><td>{p.entrega_nombre}</td>
                <td>{p.medio_pago && MEDIO_ETIQUETA[p.medio_pago]}{pendientes.has(p.id) && <EstadoFiado pendiente={pendientes.get(p.id)!} total={Number(p.total)} />}</td><td className="derecha">{formatoPesos(p.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function EstadoFiado({ pendiente, total }: { pendiente: number; total: number }) {
  if (pendiente === 0) return <span className="positivo"> · ya pagado</span>
  return <span className="negativo"> · {pendiente < total ? `falta ${formatoPesos(pendiente)}` : 'sin pagar'}</span>
}
