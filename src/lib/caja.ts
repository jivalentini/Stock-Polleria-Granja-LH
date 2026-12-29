import { useCallback, useEffect, useState } from 'react'
import { supabase, mensajeError } from './supabase'
import { ordenarProductos, SELECT_PRODUCTO } from './productos'
import type { MedioPago, Producto, Unidad } from './tipos'

export type Turno = 'mediodia' | 'tarde'
export const TURNO_ETIQUETA: Record<Turno, string> = { mediodia: 'Mediodía', tarde: 'Tarde / noche' }

export const MEDIOS: { valor: MedioPago; texto: string }[] = [
  { valor: 'efectivo', texto: 'Efectivo' },
  { valor: 'mercado_pago', texto: 'Mercado Pago' },
  { valor: 'transferencia', texto: 'Transferencia' },
  { valor: 'fiado', texto: 'Fiado' },
  { valor: 'otro', texto: 'Otro' },
]

export interface CajaDia {
  id: number
  estado: 'abierta' | 'cerrada'
  turno: Turno | null
  monto_inicial: number
  abierta_por: string | null
  abierta_at: string
  cerrada_por: string | null
  cerrada_at: string | null
  total_efectivo: number | null
  total_mercado_pago: number | null
  total_transferencia: number | null
  total_fiado: number | null
  total_otro: number | null
  total_salidas: number | null
  cobros_fiado_efectivo: number | null
  efectivo_esperado: number | null
  efectivo_contado: number | null
  diferencia: number | null
  notas: string | null
}

export interface ResumenCaja {
  ventas: number
  efectivo: number
  mercado_pago: number
  transferencia: number
  fiado: number
  otro: number
  cobros_fiado_efectivo: number
  salidas: number
  efectivo_esperado: number
}

export interface ItemProducto {
  cantidad: number
  productos: { nombre: string; unidad: Unidad } | null
}

/** Lee un número escrito a mano (acepta coma). Vacío o inválido = 0. */
export const num = (s: string | undefined) => {
  const n = Number((s ?? '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : 0
}
export const centavos = (n: number | string) => Math.round(Number(n) * 100)

/** Subtotal en centavos. Solo para mostrar: el total que vale lo calcula la base. */
export const subtotalCentavos = (cantidad: number, precio: number | string) =>
  Math.round((Math.round(cantidad * 1000) * centavos(precio)) / 1000)

export const fechaHora = (f: string) => new Date(f).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hour12: false })
export const hora = (f: string) => new Date(f).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })

/** Productos activos con su stock. Se refresca solo: los pedidos también lo van descontando. */
export function useProductos() {
  const [productos, setProductos] = useState<Producto[]>([])
  const [error, setError] = useState<string | null>(null)

  const recargar = useCallback(async () => {
    const { data, error } = await supabase.from('productos').select(SELECT_PRODUCTO).eq('activo', true)
    setError(error ? mensajeError(error) : null)
    if (data) setProductos(ordenarProductos(data as unknown as Producto[]))
  }, [])

  useEffect(() => {
    recargar()
    const t = setInterval(recargar, 30_000)
    window.addEventListener('focus', recargar)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', recargar)
    }
  }, [recargar])

  return { productos, error, recargar }
}
