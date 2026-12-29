const pesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' })
const cantidad = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 })

export const formatoPesos = (n: number | string) => pesos.format(Number(n))
export const formatoCantidad = (n: number | string, unidad?: string) =>
  `${cantidad.format(Number(n))}${unidad ? ` ${unidad === 'kg' ? 'kg' : 'u.'}` : ''}`
