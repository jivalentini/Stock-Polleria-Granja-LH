export type Rol = 'super_admin' | 'admin' | 'caja' | 'repartidor'
export type Unidad = 'kg' | 'unidad'
export type MedioPago = 'efectivo' | 'mercado_pago' | 'transferencia' | 'fiado' | 'otro'
export type EstadoPedido = 'pendiente' | 'preparado' | 'en_reparto' | 'entregado' | 'cancelado'

export interface Perfil {
  id: string
  nombre: string
  rol: Rol
  reparto_id: number | null
  activo: boolean
}

export interface Reparto {
  id: number
  nombre: string
  zona: string | null
  mp_caja_id: string | null
  activo: boolean
}

export interface Producto {
  id: number
  nombre: string
  descripcion: string | null
  unidad: Unidad
  precio: number
  stock: number
  stock_minimo: number
  reserva_local: number
  activo: boolean
  visible_web: boolean
  categoria_id: number | null
  orden: number | null
  imagen: string | null
  categorias: { nombre: string; orden: number } | null
}

export interface Cliente {
  id: number
  nombre: string
  apellido: string
  telefono: string | null
  direccion: string | null
  reparto_id: number | null
  localidad_id: number | null
  saldo: number
  notas: string | null
  activo: boolean
}

export interface Localidad {
  id: number
  nombre: string
  reparto_id: number | null
  orden: number
  activo: boolean
}

export interface DatosTicket {
  nombre_local: string
  direccion: string | null
  telefono: string | null
  cuit: string | null
  ticket_encabezado: string | null
  ticket_pie: string | null
}

export const ROL_ETIQUETA: Record<Rol, string> = {
  super_admin: 'Super administrador',
  admin: 'Administrador',
  caja: 'Caja del local',
  repartidor: 'Repartidor',
}

/** El super administrador puede todo lo que puede un admin (la base aplica la misma regla). */
export const esAdmin = (rol?: Rol) => rol === 'admin' || rol === 'super_admin'
