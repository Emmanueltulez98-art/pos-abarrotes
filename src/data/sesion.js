// Guarda la tienda con la que se está trabajando en este momento
let tienda = null

export function setTienda(t) {
  tienda = t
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
