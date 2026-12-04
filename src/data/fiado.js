// Capa de datos del fiado (cuentas por cobrar) en Supabase.
import { supabase } from '../lib/supabase.js'
import { tiendaId } from './sesion.js'

function aCliente(r) {
  return {
    id: r.id,
    nombre: r.nombre,
    telefono: r.telefono || '',
    limite: r.limite === null || r.limite === undefined ? null : Number(r.limite),
    notas: r.notas || '',
    saldo: Number(r.saldo || 0),
    ultimoAbono: r.ultimo_abono,
    ultimoMovimiento: r.ultimo_movimiento,
  }
}

function aMovimiento(r) {
  return {
    id: r.id,
    clienteId: r.cliente_id,
    tipo: r.tipo, // 'cargo' | 'abono'
    monto: Number(r.monto),
    ventaId: r.venta_id,
    nota: r.nota || '',
    fecha: r.fecha,
  }
}

// Clientes con su saldo, ordenados por nombre
export async function obtenerClientes() {
  const { data, error } = await supabase
    .from('clientes_saldo')
    .select('*')
    .eq('tienda_id', tiendaId())
    .order('nombre')
    .range(0, 4999)
  if (error) throw new Error(error.message)
  return data.map(aCliente)
}

// Crea o actualiza un cliente; devuelve el cliente guardado
export async function guardarCliente(cliente) {
  const fila = {
    tienda_id: tiendaId(),
    nombre: cliente.nombre.trim(),
    telefono: cliente.telefono?.trim() || null,
    limite: cliente.limite === '' || cliente.limite === null || cliente.limite === undefined ? null : Number(cliente.limite),
    notas: cliente.notas?.trim() || null,
  }
  const consulta = cliente.id
    ? supabase.from('clientes').update(fila).eq('id', cliente.id).select('id').single()
    : supabase.from('clientes').insert(fila).select('id').single()
  const { data, error } = await consulta
  if (error) throw new Error(error.message)
  const { data: conSaldo, error: e2 } = await supabase.from('clientes_saldo').select('*').eq('id', data.id).single()
  if (e2) throw new Error(e2.message)
  return aCliente(conSaldo)
}

export async function eliminarCliente(id) {
  const { error } = await supabase.from('clientes').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

// Historial de un cliente, del más reciente al más antiguo
export async function obtenerMovimientos(clienteId) {
  const { data, error } = await supabase
    .from('fiado_movimientos')
    .select('*')
    .eq('cliente_id', clienteId)
    .order('fecha', { ascending: false })
    .range(0, 999)
  if (error) throw new Error(error.message)
  return data.map(aMovimiento)
}

export async function registrarAbono({ clienteId, monto, nota }) {
  const { data, error } = await supabase.rpc('registrar_abono', {
    p_tienda: tiendaId(),
    p_cliente: clienteId,
    p_monto: monto,
    p_nota: nota || null,
  })
  if (error) throw new Error(error.message)
  return aMovimiento(data)
}

// Abonos recibidos entre dos fechas (para el efectivo esperado en Reportes)
export async function obtenerAbonos({ desde, hasta }) {
  const { data, error } = await supabase
    .from('fiado_movimientos')
    .select('monto, fecha')
    .eq('tienda_id', tiendaId())
    .eq('tipo', 'abono')
    .gte('fecha', desde.toISOString())
    .lt('fecha', hasta.toISOString())
    .range(0, 9999)
  if (error) throw new Error(error.message)
  return data.map((r) => ({ monto: Number(r.monto), fecha: r.fecha }))
}

// Enlace de WhatsApp con un recordatorio amable del saldo
export function enlaceWhatsApp(cliente, nombreTienda, saldoTexto) {
  let tel = (cliente.telefono || '').replace(/\D/g, '')
  if (tel.length === 10) tel = `52${tel}`
  if (tel.length < 11) return null
  const mensaje = `Hola ${cliente.nombre}, te saluda ${nombreTienda}. Te recuerdo que tienes un saldo pendiente de ${saldoTexto}. Puedes pasar a abonar cuando gustes. Gracias.`
  return `https://wa.me/${tel}?text=${encodeURIComponent(mensaje)}`
}
