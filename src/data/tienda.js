import { supabase } from '../lib/supabase.js'

// La primera tienda del usuario (por ahora cada usuario tiene una).
// Se piden todas las columnas para traer también los datos del ticket.
export async function obtenerMiTienda() {
  const { data, error } = await supabase.from('tiendas').select('*').order('creado').limit(1).maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

export async function crearTienda(nombre) {
  const { data, error } = await supabase.from('tiendas').insert({ nombre }).select('*').single()
  if (error) throw new Error(error.message)
  return data
}

// Nombre, dirección, teléfono, mensaje y ancho de papel que salen en el ticket
export async function guardarDatosTienda(id, { nombre, direccion, telefono, mensaje, ancho }) {
  const { data, error } = await supabase
    .from('tiendas')
    .update({
      nombre: nombre.trim(),
      direccion: direccion.trim() || null,
      telefono: telefono.trim() || null,
      mensaje_ticket: mensaje.trim() || null,
      ancho_ticket: Number(ancho) === 80 ? 80 : 58,
    })
    .eq('id', id)
    .select('*')
    .single()
  if (error) {
    if (/column|schema cache/i.test(error.message)) {
      throw new Error('Falta correr el archivo 06_datos_tienda.sql en Supabase.')
    }
    throw new Error(error.message)
  }
  return data
}
