// Capa de datos del corte de caja en Supabase.
import { supabase } from '../lib/supabase.js'
import { tiendaId } from './sesion.js'

const n = (v) => Number(v || 0)

function mensaje(error) {
  if (/row-level security/i.test(error.message)) return 'Tu suscripción no está activa: no se puede registrar.'
  return error.message
}

function aCorte(r) {
  return {
    id: r.id,
    folio: r.folio,
    desde: r.desde,
    hasta: r.hasta,
    fondoInicial: n(r.fondo_inicial),
    numVentas: r.num_ventas,
    ventasEfectivo: n(r.ventas_efectivo),
    ventasFiado: n(r.ventas_fiado),
    abonos: n(r.abonos),
    entradas: n(r.entradas),
    salidas: n(r.salidas),
    devoluciones: n(r.devoluciones),
    esperado: n(r.esperado),
    contado: n(r.contado),
    diferencia: n(r.diferencia),
    fondoSiguiente: n(r.fondo_siguiente),
    retiro: n(r.retiro),
    conteo: r.conteo || null,
    notas: r.notas || '',
    anulado: !!r.anulado_en,
    motivoAnulacion: r.motivo_anulacion || '',
  }
}

// Lo que lleva la caja abierta (desde el último corte hasta ahora)
export async function obtenerResumenCaja() {
  const { data, error } = await supabase.rpc('resumen_caja', { p_tienda: tiendaId() })
  if (error) throw new Error(mensaje(error))
  return {
    desde: data.desde,
    fondoInicial: n(data.fondo_inicial),
    numVentas: data.num_ventas,
    ventasEfectivo: n(data.ventas_efectivo),
    ventasFiado: n(data.ventas_fiado),
    abonos: n(data.abonos),
    entradas: n(data.entradas),
    salidas: n(data.salidas),
    devoluciones: n(data.devoluciones),
    esperado: n(data.esperado),
  }
}

// Desde cuándo está abierta la caja (lo usa el cajero, que no ve el resumen)
export async function obtenerCajaAbiertaDesde() {
  const { data, error } = await supabase.rpc('caja_abierta_desde', { t: tiendaId() })
  if (error) throw new Error(mensaje(error))
  return data
}

// Entradas y salidas de efectivo desde una fecha (las de la caja abierta)
export async function obtenerMovimientosCaja(desde) {
  const { data, error } = await supabase
    .from('movimientos_caja')
    .select('*')
    .eq('tienda_id', tiendaId())
    .gt('fecha', desde)
    .order('fecha', { ascending: false })
    .range(0, 999)
  if (error) throw new Error(mensaje(error))
  return data.map((r) => ({ id: r.id, tipo: r.tipo, monto: n(r.monto), concepto: r.concepto, fecha: r.fecha }))
}

export async function registrarMovimientoCaja({ tipo, monto, concepto }) {
  const { error } = await supabase
    .from('movimientos_caja')
    .insert({ tienda_id: tiendaId(), tipo, monto, concepto: concepto.trim() })
  if (error) throw new Error(mensaje(error))
}

export async function eliminarMovimientoCaja(id) {
  const { data, error } = await supabase.from('movimientos_caja').delete().eq('id', id).select('id')
  if (error) throw new Error(mensaje(error))
  if (!data || data.length === 0) throw new Error('No se puede borrar: ese movimiento ya quedó en un corte.')
}

// Cierra la caja: guarda lo contado y el fondo que se queda para el siguiente corte
export async function registrarCorte({ contado, fondoSiguiente, conteo, notas }) {
  const { data, error } = await supabase.rpc('registrar_corte', {
    p_tienda: tiendaId(),
    p_contado: contado,
    p_fondo_siguiente: fondoSiguiente,
    p_conteo: conteo,
    p_notas: notas || null,
  })
  if (error) throw new Error(mensaje(error))
  return aCorte(data)
}

// Cortes anteriores, del más reciente al más antiguo
export async function obtenerCortes() {
  const { data, error } = await supabase
    .from('cortes')
    .select('*')
    .eq('tienda_id', tiendaId())
    .order('hasta', { ascending: false })
    .range(0, 199)
  if (error) throw new Error(mensaje(error))
  return data.map(aCorte)
}

// Anula el último corte: la caja se vuelve a abrir para contar de nuevo
export async function anularCorte(id, motivo) {
  const { error } = await supabase.rpc('anular_corte', { p_corte: id, p_motivo: motivo })
  if (error) {
    if (/anular_corte/i.test(error.message)) throw new Error('Falta correr el archivo 07_usuarios.sql en Supabase.')
    throw new Error(mensaje(error))
  }
}
