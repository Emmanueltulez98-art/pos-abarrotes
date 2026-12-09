// Capa de datos de ventas (Supabase).
import { supabase } from '../lib/supabase.js'
import { tiendaId } from './sesion.js'

// Fila de la base de datos (con sus partidas) -> objeto que usa la app.
// "total" y "partidas" ya vienen sin lo devuelto; "partidasOriginales" trae todo lo que se vendió.
function aVenta(r) {
  const originales = (r.venta_partidas || []).map((p) => ({
    id: p.id,
    productoId: p.producto_id,
    nombre: p.nombre,
    unidad: p.unidad,
    precio: Number(p.precio),
    cantidad: Number(p.cantidad),
    importe: Number(p.importe),
    devuelto: Number(p.devuelto || 0),
    importeDevuelto: Number(p.importe_devuelto || 0),
    // Costo unitario al momento de la venta (vacío si el producto no tenía costo)
    costo: p.costo === null || p.costo === undefined ? null : Number(p.costo),
  }))
  return {
    id: r.id,
    folio: r.folio,
    fecha: r.fecha,
    total: Number(r.total) - Number(r.devuelto || 0),
    totalOriginal: Number(r.total),
    devuelto: Number(r.devuelto || 0),
    cancelada: !!r.cancelada,
    metodoPago: r.metodo_pago,
    pago: Number(r.pago),
    cambio: Number(r.cambio),
    demo: r.demo,
    clienteId: r.cliente_id || null,
    usuarioId: r.usuario_id || null,
    partidasOriginales: originales,
    partidas: originales
      .filter((p) => p.cantidad - p.devuelto > 0.0005)
      .map((p) => ({ ...p, cantidad: p.cantidad - p.devuelto, importe: p.importe - p.importeDevuelto })),
  }
}

// Una venta con sus partidas (para devolver productos)
export async function obtenerVenta(id) {
  const { data, error } = await supabase.from('ventas').select('*, venta_partidas(*)').eq('id', id).single()
  if (error) throw new Error(error.message)
  return aVenta(data)
}

// Devuelve productos de una venta (o la cancela completa). partidas: [{ partidaId, cantidad }]
export async function devolverVenta(ventaId, partidas, motivo) {
  const { data, error } = await supabase.rpc('devolver_venta', {
    p_venta: ventaId,
    p_partidas: partidas,
    p_motivo: motivo,
  })
  if (error) {
    if (/devolver_venta/i.test(error.message)) throw new Error('Falta correr el archivo 10_devoluciones.sql en Supabase.')
    throw new Error(error.message)
  }
  return {
    id: data.id,
    folio: data.folio,
    ventaFolio: data.venta_folio,
    fecha: data.fecha,
    total: Number(data.total),
    efectivo: Number(data.efectivo),
    credito: Number(data.credito),
    motivo: data.motivo,
    completa: !!data.completa,
    partidas: (data.partidas || []).map((p) => ({
      nombre: p.nombre,
      unidad: p.unidad,
      precio: Number(p.precio),
      cantidad: Number(p.cantidad),
      importe: Number(p.importe),
    })),
  }
}

// Ventas de la tienda (opcionalmente entre dos fechas), de la más nueva a la más vieja.
// Supabase entrega máximo 1000 filas por consulta, así que pedimos por páginas.
export async function obtenerVentas({ desde, hasta } = {}) {
  const todas = []
  const tam = 1000
  for (let i = 0; ; i += tam) {
    let q = supabase
      .from('ventas')
      .select('*, venta_partidas(*)')
      .eq('tienda_id', tiendaId())
      .order('fecha', { ascending: false })
      .range(i, i + tam - 1)
    if (desde) q = q.gte('fecha', desde.toISOString())
    if (hasta) q = q.lt('fecha', hasta.toISOString())
    const { data, error } = await q
    if (error) throw new Error(error.message)
    todas.push(...data.map(aVenta))
    if (data.length < tam) break
  }
  return todas
}

// Registra la venta, sus partidas y descuenta inventario en una sola operación (función en Supabase)
export async function registrarVenta({ partidas, pago, metodo = 'efectivo', clienteId = null }) {
  const { data, error } = await supabase.rpc('registrar_venta', {
    p_tienda: tiendaId(),
    p_partidas: partidas,
    p_pago: metodo === 'fiado' ? 0 : pago,
    p_metodo: metodo,
    p_cliente: metodo === 'fiado' ? clienteId : null,
  })
  if (error) throw new Error(error.message)
  return aVenta({ ...data, venta_partidas: partidas.map((p) => ({ ...p, producto_id: p.productoId })) })
}

async function insertarEnLotes(tabla, filas, tam = 500) {
  for (let i = 0; i < filas.length; i += tam) {
    const { error } = await supabase.from(tabla).insert(filas.slice(i, i + tam))
    if (error) throw new Error(error.message)
  }
}

// Agrega varias ventas de golpe con folios consecutivos (datos de prueba; no descuenta inventario)
export async function importarVentas(nuevas) {
  const t = tiendaId()
  const { data: ultima, error } = await supabase
    .from('ventas')
    .select('folio')
    .eq('tienda_id', t)
    .order('folio', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)

  let folio = ultima?.[0]?.folio ?? 0
  const ordenadas = [...nuevas].sort((a, b) => a.fecha.localeCompare(b.fecha))
  const filasVentas = ordenadas.map((v) => ({
    id: v.id,
    tienda_id: t,
    folio: ++folio,
    fecha: v.fecha,
    total: v.total,
    metodo_pago: 'efectivo',
    pago: v.pago,
    cambio: v.cambio,
    demo: !!v.demo,
  }))
  const filasPartidas = ordenadas.flatMap((v) =>
    v.partidas.map((p) => ({
      venta_id: v.id,
      producto_id: p.productoId,
      nombre: p.nombre,
      unidad: p.unidad,
      precio: p.precio,
      cantidad: p.cantidad,
      importe: p.importe,
    })),
  )
  await insertarEnLotes('ventas', filasVentas)
  await insertarEnLotes('venta_partidas', filasPartidas, 1000)
}

// Borra solo las ventas de prueba (sus partidas se borran solas)
export async function eliminarVentasDemo() {
  const { error } = await supabase.from('ventas').delete().eq('tienda_id', tiendaId()).eq('demo', true)
  if (error) throw new Error(error.message)
}
