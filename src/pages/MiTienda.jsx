import { useState } from 'react'
import { guardarDatosTienda } from '../data/tienda.js'
import { TicketVenta } from '../components/Tickets.jsx'
import { imprimir } from '../components/Impresion.jsx'

// Venta de ejemplo para ver y probar cómo sale el ticket
const EJEMPLO = {
  folio: 1,
  fecha: new Date().toISOString(),
  total: 77,
  metodoPago: 'efectivo',
  pago: 100,
  cambio: 23,
  partidas: [
    { nombre: 'Refresco de cola 600 ml', unidad: 'pieza', cantidad: 2, precio: 20, importe: 40 },
    { nombre: 'Frijol negro', unidad: 'kg', cantidad: 0.5, precio: 38, importe: 19 },
    { nombre: 'Pan dulce', unidad: 'pieza', cantidad: 2, precio: 9, importe: 18 },
  ],
}

// Ventana "Mi tienda": datos que salen en el ticket impreso
export default function MiTienda({ tienda, alGuardar, alCerrar }) {
  const [form, setForm] = useState({
    nombre: tienda?.nombre || '',
    direccion: tienda?.direccion || '',
    telefono: tienda?.telefono || '',
    mensaje: tienda?.mensaje_ticket ?? '¡Gracias por su compra!',
    ancho: tienda?.ancho_ticket === 80 ? 80 : 58,
  })
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)

  const cambiar = (campo) => (e) => setForm({ ...form, [campo]: e.target.value })

  async function guardar(e) {
    e.preventDefault()
    if (!form.nombre.trim()) return setError('Escribe el nombre de la tienda.')
    setGuardando(true)
    setError('')
    try {
      const t = await guardarDatosTienda(tienda.id, form)
      alGuardar(t)
    } catch (err) {
      setError(err.message)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && alCerrar()}>
      <form className="ventana" onSubmit={guardar}>
        <div>
          <h2>Mi tienda</h2>
          <p className="sub">Estos datos salen en el ticket impreso.</p>
        </div>
        <label>
          Nombre de la tienda *
          <input autoFocus value={form.nombre} onChange={cambiar('nombre')} />
        </label>
        <label>
          Dirección <small>(opcional)</small>
          <input value={form.direccion} onChange={cambiar('direccion')} placeholder="Ej. Av. Juárez 120, Ocotlán, Jal." />
        </label>
        <label>
          Teléfono o WhatsApp <small>(opcional)</small>
          <input type="tel" value={form.telefono} onChange={cambiar('telefono')} placeholder="Ej. 392 123 4567" />
        </label>
        <label>
          Mensaje al pie del ticket <small>(opcional)</small>
          <input value={form.mensaje} onChange={cambiar('mensaje')} placeholder="¡Gracias por su compra!" />
        </label>
        <div className="campo">
          Ancho del rollo de tu impresora
          <div className="pestanas">
            <button type="button" className={form.ancho === 58 ? 'activo' : ''} onClick={() => setForm({ ...form, ancho: 58 })}>
              58 mm
            </button>
            <button type="button" className={form.ancho === 80 ? 'activo' : ''} onClick={() => setForm({ ...form, ancho: 80 })}>
              80 mm
            </button>
          </div>
        </div>

        <div className={`vista-ticket ancho-${form.ancho}`} aria-label="Vista previa del ticket">
          <TicketVenta venta={EJEMPLO} tienda={form} />
        </div>

        <p className="ayuda-impresion">
          <strong>La primera vez que imprimas:</strong> en el cuadro de impresión elige tu impresora de tickets, en
          "Más opciones" pon <strong>Márgenes: Ninguno</strong> y quita <strong>Encabezados y pies de página</strong>.
          Chrome lo recuerda para las siguientes veces.
        </p>

        {error && <p className="error">{error}</p>}
        <div className="botones">
          <button type="button" className="boton-izquierda" onClick={() => imprimir(<TicketVenta venta={EJEMPLO} tienda={form} />, { ancho: form.ancho })}>
            Imprimir prueba
          </button>
          <button type="button" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="primario" disabled={guardando}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </form>
    </div>
  )
}
