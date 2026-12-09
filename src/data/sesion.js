// Guarda la tienda con la que se está trabajando en este momento
let tienda = null
let rol = 'dueno' // 'dueno' o 'cajero'
let usuario = null

// Quién inició sesión (para saber cuáles ventas son suyas)
export function setUsuario(id) {
  usuario = id
}

export function usuarioId() {
  return usuario
}

export function setTienda(t, r = 'dueno') {
  tienda = t
  rol = r === 'cajero' ? 'cajero' : 'dueno'
}

// El dueño puede todo; el cajero solo vende, fía, registra entradas y salidas de efectivo
export function esDueno() {
  return rol === 'dueno'
}

export function tiendaId() {
  if (!tienda) throw new Error('No hay una tienda seleccionada.')
  return tienda.id
}

export function nombreTienda() {
  return tienda?.nombre ?? ''
}

// Datos que salen en el encabezado y pie del ticket impreso
export function datosTienda() {
  return {
    nombre: tienda?.nombre ?? '',
    direccion: tienda?.direccion ?? '',
    telefono: tienda?.telefono ?? '',
    mensaje: tienda?.mensaje_ticket ?? '¡Gracias por su compra!',
    ancho: tienda?.ancho_ticket === 80 ? 80 : 58,
  }
}
