import { supabase } from './supabase'
import type { EstadoPedido, MedioPago, Unidad } from './tipos'

export interface ItemPedido {
  id: number
  cantidad: number
  precio_unitario: number
  subtotal: number
  productos: { nombre: string; unidad: Unidad } | null
}

export interface Pedido {
  id: number
  cliente_id: number
  reparto_id: number | null
  estado: EstadoPedido
  origen: 'interno' | 'web'
  medio_pago: MedioPago | null
  cobrado: boolean
  total: number
  entrega_nombre: string
  entrega_telefono: string | null
  entrega_direccion: string | null
  entrega_localidad: string | null
  notas: string | null
  created_at: string
  entregado_at: string | null
  cancelado_motivo: string | null
  pedido_items: ItemPedido[]
  clientes: { nombre: string; apellido: string } | null
}

export const SELECT_PEDIDO =
  'id, cliente_id, reparto_id, estado, origen, medio_pago, cobrado, total, entrega_nombre, entrega_telefono, ' +
  'entrega_direccion, entrega_localidad, notas, created_at, entregado_at, cancelado_motivo, ' +
  'pedido_items(id, cantidad, precio_unitario, subtotal, productos(nombre, unidad)), clientes(nombre, apellido)'

export const ESTADO_ETIQUETA: Record<EstadoPedido, string> = {
  pendiente: 'Pendiente',
  preparado: 'Preparado',
  en_reparto: 'En reparto',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
}

export const MEDIO_ETIQUETA: Record<MedioPago, string> = {
  efectivo: 'Efectivo',
  mercado_pago: 'Mercado Pago',
  transferencia: 'Transferencia',
  fiado: 'Fiado (a cuenta)',
  otro: 'Otro',
}

const comparable = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** Nombre del cliente al que se carga el pedido, solo si no coincide con el de la entrega (p. ej. teléfono compartido). */
export function otraCuenta(p: Pedido): string | null {
  if (!p.clientes) return null
  const nombre = `${p.clientes.nombre} ${p.clientes.apellido}`.trim()
  return comparable(nombre) === comparable(p.entrega_nombre) ? null : nombre
}

/** Llama a cada cambio en la tabla pedidos (Realtime respeta RLS: cada uno recibe solo lo que puede ver). */
export function escucharPedidos(canal: string, alCambiar: () => void) {
  const ch = supabase
    .channel(canal)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, () => alCambiar())
    // al conectar y al reconectar: trae lo que se cargó mientras no había conexión
    .subscribe((estado) => { if (estado === 'SUBSCRIBED') alCambiar() })
  const alVolver = () => { if (document.visibilityState === 'visible') alCambiar() }
  document.addEventListener('visibilitychange', alVolver)
  return () => {
    document.removeEventListener('visibilitychange', alVolver)
    supabase.removeChannel(ch)
  }
}

export const linkWhatsApp = (tel: string | null) => {
  if (!tel) return null
  const d = tel.replace(/\D/g, '')
  return `https://wa.me/${d.startsWith('54') ? d : `549${d}`}`
}
export const linkMapa = (dir: string | null, localidad: string | null) =>
  dir ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([dir, localidad, 'Santa Fe, Argentina'].filter(Boolean).join(', '))}` : null
