import { supabase } from './supabase'
import type { Producto } from './tipos'

export const SELECT_PRODUCTO = '*, categorias(nombre, orden)'
export const SIN_CATEGORIA = 'Otros'

/** Por apartado, posición y nombre. Lo que no tiene apartado o posición va al final. */
export const ordenarProductos = (ps: Producto[]) =>
  [...ps].sort((a, b) =>
    (a.categorias?.orden ?? Infinity) === (b.categorias?.orden ?? Infinity)
      ? (a.orden ?? 1e9) - (b.orden ?? 1e9) || a.nombre.localeCompare(b.nombre, 'es')
      : (a.categorias?.orden ?? Infinity) - (b.categorias?.orden ?? Infinity))

/** Agrupa respetando el orden en que vienen. */
export function agrupar<T>(items: T[], categoria: (x: T) => string | null | undefined) {
  const grupos = new Map<string, T[]>()
  for (const x of items) {
    const c = categoria(x) ?? SIN_CATEGORIA
    grupos.set(c, [...(grupos.get(c) ?? []), x])
  }
  return [...grupos].map(([nombre, productos]) => ({ nombre, productos }))
}

const bucket = () => supabase.storage.from('productos')

export const urlImagen = (archivo: string) => bucket().getPublicUrl(archivo).data.publicUrl

const LADO_MAXIMO = 800

/** Achica la foto (una de celular pesa varios MB) y la deja en JPEG. */
async function achicar(archivo: File): Promise<Blob> {
  const foto = await createImageBitmap(archivo).catch(() => {
    throw new Error('No se pudo leer la imagen. Probá con una foto JPG o PNG.')
  })
  const escala = Math.min(1, LADO_MAXIMO / Math.max(foto.width, foto.height))
  const lienzo = document.createElement('canvas')
  lienzo.width = Math.max(1, Math.round(foto.width * escala))
  lienzo.height = Math.max(1, Math.round(foto.height * escala))
  const ctx = lienzo.getContext('2d')!
  ctx.fillStyle = '#fff' // los PNG transparentes quedarían con fondo negro
  ctx.fillRect(0, 0, lienzo.width, lienzo.height)
  ctx.drawImage(foto, 0, 0, lienzo.width, lienzo.height)
  foto.close()
  return new Promise((ok, mal) =>
    lienzo.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo procesar la imagen.'))), 'image/jpeg', 0.82))
}

/** Sube la imagen con un nombre nuevo (nunca pisa otra, así el navegador la puede guardar) y devuelve ese nombre. */
export async function subirImagen(archivo: File): Promise<string> {
  const nombre = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`
  await subir(nombre, await achicar(archivo))
  return nombre
}

async function subir(nombre: string, contenido: Blob) {
  const { error } = await bucket().upload(nombre, contenido, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (error) throw error
}

export const borrarImagen = (nombre: string) => bucket().remove([nombre])

// ---------- backups: las imágenes no están en la base, viajan dentro del archivo ----------

export type ImagenesBackup = Record<string, string>

const aDataUrl = (b: Blob) =>
  new Promise<string>((ok, mal) => {
    const r = new FileReader()
    r.onload = () => ok(r.result as string)
    r.onerror = () => mal(r.error)
    r.readAsDataURL(b)
  })

export async function bajarImagenes(nombres: string[]) {
  const imagenes: ImagenesBackup = {}
  let fallidas = 0
  await Promise.all(nombres.map(async (n) => {
    try {
      const r = await fetch(urlImagen(n))
      if (!r.ok) throw new Error()
      imagenes[n] = await aDataUrl(await r.blob())
    } catch {
      fallidas++
    }
  }))
  return { imagenes, fallidas }
}

/** Vuelve a subir las imágenes que falten. Devuelve cuántas no se pudieron subir. */
export async function reponerImagenes(imagenes: ImagenesBackup) {
  let fallidas = 0
  await Promise.all(Object.entries(imagenes).map(async ([nombre, datos]) => {
    try {
      await subir(nombre, await (await fetch(datos)).blob())
    } catch (e) {
      // si todavía está subida no hay nada que reponer
      if ((e as { statusCode?: string }).statusCode !== '409') fallidas++
    }
  }))
  return fallidas
}
