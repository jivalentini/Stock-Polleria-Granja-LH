import { useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase, mensajeError } from '../../lib/supabase'
import { formatoPesos } from '../../lib/formato'
import { centavos, MEDIOS, num, useProductos } from '../../lib/caja'
import { useTicket } from '../../components/Ticket'
import type { Cliente, MedioPago } from '../../lib/tipos'
import { GrillaProductos, itemsDe, ListaElegidos, sinStock, totalCentavos, type Cantidades } from './SelectorProductos'

const nuevaClave = () => crypto.randomUUID?.() ?? null

/** Venta del mostrador. Stock, precios y total los resuelve registrar_venta_local en la base. */
export default function Vender({ onVenta }: { onVenta: () => void }) {
  const { productos, error: errorProductos, recargar } = useProductos()
  const [cantidades, setCantidades] = useState<Cantidades>({})
  const [modo, setModo] = useState<MedioPago | 'combinado'>('efectivo')
  const [montos, setMontos] = useState<Partial<Record<MedioPago, string>>>({})
  const [pagaCon, setPagaCon] = useState('')
  const [cliente, setCliente] = useState<Cliente | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ ventaId: number; texto: string } | null>(null)
  const { imprimir, ticket, error: errorTicket, preparando } = useTicket()
  const [enviando, setEnviando] = useState(false)

  // Si se corta internet y el cajero reintenta la misma venta, la clave evita que se cargue dos veces.
  const clave = useRef<string | null>(null)
  useEffect(() => {
    clave.current = nuevaClave()
  }, [cantidades, modo, montos, cliente])

  const items = itemsDe(productos, cantidades)
  const total = totalCentavos(productos, cantidades)
  const faltantes = sinStock(productos, cantidades)
  const pagos = modo === 'combinado'
    ? MEDIOS.map((m) => ({ medio_pago: m.valor, monto: centavos(num(montos[m.valor])) / 100 })).filter((p) => p.monto > 0)
    : [{ medio_pago: modo, monto: total / 100 }]
  const resta = total - pagos.reduce((s, p) => s + centavos(p.monto), 0)
  const hayFiado = pagos.some((p) => p.medio_pago === 'fiado')
  const vuelto = modo === 'efectivo' && num(pagaCon) > 0 ? centavos(num(pagaCon)) - total : null

  function limpiar() {
    setCantidades({}); setModo('efectivo'); setMontos({}); setPagaCon(''); setCliente(null)
  }

  async function cobrar(e: FormEvent) {
    e.preventDefault()
    setError(null); setAviso(null)
    if (items.length === 0) return setError('Agregá al menos un producto.')
    if (hayFiado && !cliente) return setError('Para vender fiado elegí el cliente.')
    if (resta !== 0) return setError('Los pagos no suman el total.')
    setEnviando(true)
    const { data, error } = await supabase.rpc('registrar_venta_local', {
      p_items: items, p_pagos: pagos, p_cliente_id: hayFiado ? cliente?.id : null, p_clave: clave.current,
    })
    setEnviando(false)
    recargar()
    // sin código = no hubo respuesta de la base (internet)
    if (error) return setError(error.code ? mensajeError(error) : 'Se cortó la conexión. Volvé a tocar Cobrar sin cambiar nada: la venta no se carga dos veces.')
    setAviso({
      ventaId: data.venta_id,
      texto: `Venta #${data.venta_id} registrada: ${formatoPesos(data.total)}.${vuelto && vuelto > 0 ? ` Vuelto: ${formatoPesos(vuelto / 100)}.` : ''}`,
    })
    limpiar()
    onVenta()
  }

  function cambiar(c: Cantidades) {
    setAviso(null); setError(null)
    setCantidades(c)
  }

  return (
    <div className="vender">
      <GrillaProductos productos={productos} cantidades={cantidades} onCambio={cambiar} />

      <form className="tarjeta plana cobro" onSubmit={cobrar}>
        <div className="encabezado">
          <h2>Venta</h2>
          {Object.keys(cantidades).length > 0 && <button type="button" className="secundario" onClick={limpiar}>Vaciar</button>}
        </div>
        <ListaElegidos productos={productos} cantidades={cantidades} onCambio={cambiar} />
        <p className="total-venta"><span>Total</span><strong>{formatoPesos(total / 100)}</strong></p>

        <div className="medios" role="group" aria-label="Medio de pago">
          {MEDIOS.map((m) => (
            <button key={m.valor} type="button" aria-pressed={modo === m.valor} className={modo === m.valor ? '' : 'secundario'}
              onClick={() => setModo(m.valor)}>{m.texto}</button>
          ))}
          <button type="button" aria-pressed={modo === 'combinado'} className={modo === 'combinado' ? '' : 'secundario'}
            onClick={() => setModo('combinado')}>Combinado</button>
        </div>

        {modo === 'efectivo' && (
          <div className="fila">
            <label>Paga con (opcional)
              <input type="number" inputMode="decimal" min="0" step="0.01" value={pagaCon} onChange={(e) => setPagaCon(e.target.value)} />
            </label>
            {vuelto !== null && total > 0 && (
              <p className={vuelto < 0 ? 'negativo' : 'positivo'}>
                {vuelto < 0 ? `Faltan ${formatoPesos(-vuelto / 100)}` : `Vuelto ${formatoPesos(vuelto / 100)}`}
              </p>
            )}
          </div>
        )}

        {modo === 'combinado' && (
          <div className="combinado">
            {MEDIOS.map((m) => (
              <div key={m.valor}>
                <label htmlFor={`pago-${m.valor}`}>{m.texto}</label>
                <input id={`pago-${m.valor}`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0"
                  value={montos[m.valor] ?? ''} onChange={(e) => setMontos({ ...montos, [m.valor]: e.target.value })} />
                <button type="button" className="enlace" disabled={resta <= 0} aria-label={`Poner el resto en ${m.texto}`}
                  onClick={() => setMontos({ ...montos, [m.valor]: String((centavos(num(montos[m.valor])) + resta) / 100) })}>El resto</button>
              </div>
            ))}
            {total > 0 && (
              <p className={resta === 0 ? 'positivo' : 'negativo'}>
                {resta === 0 ? 'Los pagos cubren el total.' : resta > 0 ? `Faltan ${formatoPesos(resta / 100)}` : `Sobran ${formatoPesos(-resta / 100)}`}
              </p>
            )}
          </div>
        )}

        {(modo === 'fiado' || hayFiado) && <ElegirCliente cliente={cliente} onElegir={setCliente} />}

        {faltantes.length > 0 && <p className="error">No alcanza el stock de {faltantes.map((p) => p.nombre).join(', ')}.</p>}
        {(error ?? errorProductos) && <p className="error" role="alert">{error ?? errorProductos}</p>}
        {aviso && (
          <div className="venta-hecha">
            <p className="positivo" role="status">{aviso.texto}</p>
            <button type="button" className="secundario" disabled={preparando} onClick={() => imprimir(aviso.ventaId)}>Imprimir ticket</button>
          </div>
        )}
        {aviso && errorTicket && <p className="error" role="alert">{errorTicket}</p>}
        <button type="submit" className="cobrar" disabled={enviando || items.length === 0 || faltantes.length > 0 || resta !== 0}>
          {enviando ? 'Guardando…' : `Cobrar ${formatoPesos(total / 100)}`}
        </button>
      </form>
      {ticket}
    </div>
  )
}

function ElegirCliente({ cliente, onElegir }: { cliente: Cliente | null; onElegir: (c: Cliente | null) => void }) {
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [buscar, setBuscar] = useState('')

  useEffect(() => {
    supabase.from('clientes').select('*').eq('activo', true).order('apellido').order('nombre')
      .then(({ data }) => setClientes((data ?? []) as Cliente[]))
  }, [])

  if (cliente)
    return (
      <div className="elegido-cliente">
        <div>
          <strong>{cliente.nombre} {cliente.apellido}</strong>
          <span className="ayuda"> · {Number(cliente.saldo) > 0 ? `ya debe ${formatoPesos(cliente.saldo)}` : 'no debe nada'}</span>
        </div>
        <button type="button" className="secundario" onClick={() => onElegir(null)}>Cambiar</button>
      </div>
    )

  const q = buscar.trim().toLowerCase()
  const candidatos = q ? clientes.filter((c) => `${c.nombre} ${c.apellido} ${c.telefono ?? ''}`.toLowerCase().includes(q)).slice(0, 6) : []
  return (
    <label>¿A quién se le fía?
      <input placeholder="Buscá por nombre o teléfono…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
      {candidatos.length > 0 && (
        <ul className="sugerencias">
          {candidatos.map((c) => (
            <li key={c.id}><button type="button" className="secundario" onClick={() => { onElegir(c); setBuscar('') }}>
              {c.nombre} {c.apellido} <span className="ayuda">{c.telefono}</span>
            </button></li>
          ))}
        </ul>
      )}
      {q && candidatos.length === 0 && <span className="ayuda">No hay clientes con ese dato. Cargalo primero en Clientes.</span>}
    </label>
  )
}
