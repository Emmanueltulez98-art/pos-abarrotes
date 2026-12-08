// Cajeros de la tienda e invitaciones (solo el dueño los administra)
import { supabase } from '../lib/supabase.js'
import { tiendaId } from './sesion.js'

function mensaje(error) {
  if (/invitar_cajero|tienda_usuarios|invitaciones|schema cache/i.test(error.message) && /exist|cache/i.test(error.message)) {
    return 'Falta correr el archivo 07_usuarios.sql en Supabase.'
  }
  return error.message
}

export async function obtenerUsuarios() {
  const t = tiendaId()
  const [u, i] = await Promise.all([
    supabase.from('tienda_usuarios').select('*').eq('tienda_id', t).eq('activo', true).order('creado'),
    supabase.from('invitaciones').select('*').eq('tienda_id', t).order('creado'),
  ])
  if (u.error) throw new Error(mensaje(u.error))
  if (i.error) throw new Error(mensaje(i.error))
  return {
    usuarios: u.data.map((r) => ({ id: r.id, nombre: r.nombre, correo: r.correo, desde: r.creado })),
    invitaciones: i.data.map((r) => ({ id: r.id, nombre: r.nombre, correo: r.correo, creado: r.creado })),
  }
}

// Nombres de todos los que han usado la tienda (también los que ya no están), para los reportes
export async function nombresUsuarios() {
  const { data, error } = await supabase.from('tienda_usuarios').select('user_id, nombre').eq('tienda_id', tiendaId())
  if (error) return {}
  return Object.fromEntries(data.map((r) => [r.user_id, r.nombre]))
}

export async function invitarCajero({ nombre, correo }) {
  const { error } = await supabase.rpc('invitar_cajero', { p_tienda: tiendaId(), p_correo: correo, p_nombre: nombre })
  if (error) throw new Error(mensaje(error))
}

export async function cancelarInvitacion(id) {
  const { error } = await supabase.from('invitaciones').delete().eq('id', id)
  if (error) throw new Error(mensaje(error))
}

export async function quitarUsuario(id) {
  const { error } = await supabase.rpc('quitar_usuario', { p_usuario: id })
  if (error) throw new Error(mensaje(error))
}

// Del lado de la persona invitada
export async function aceptarInvitacion(id) {
  const { error } = await supabase.rpc('aceptar_invitacion', { p_invitacion: id })
  if (error) throw new Error(mensaje(error))
}

export async function rechazarInvitacion(id) {
  const { error } = await supabase.rpc('rechazar_invitacion', { p_invitacion: id })
  if (error) throw new Error(mensaje(error))
}

// Mensaje para mandarle al cajero por WhatsApp con las instrucciones
export function enlaceInvitacion({ nombre, correo }, tienda) {
  const texto =
    `Hola ${nombre}, te invité como cajero de ${tienda} en Orbe Tienda.\n\n` +
    `1. Entra a https://app.orbetienda.com\n` +
    `2. Elige "Crear cuenta" con este correo: ${correo}\n` +
    `3. Confirma tu correo con el enlace que te llega\n` +
    `4. Entra y acepta la invitación`
  return `https://wa.me/?text=${encodeURIComponent(texto)}`
}

// Cajas que usa la tienda (dueño + cajeros) y cuántas permite su plan
export async function infoCajas() {
  const t = tiendaId()
  const [u, l] = await Promise.all([
    supabase.rpc('cajas_usadas', { t }),
    supabase.rpc('limite_cajas', { t }),
  ])
  if (u.error || l.error) return null // falta correr 08_planes.sql
  return { usadas: u.data, limite: l.data }
}
