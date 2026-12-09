import { useEffect, useState } from 'react'
import { obtenerVentas } from '../data/ventas.js'
import { esDueno, usuarioId } from '../data/sesion.js'
import DevolverVenta from './DevolverVenta.jsx'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const hora = (f) => new Date(f).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
const DIEZ_MIN = 10 * 60 * 1000

// Ventas de hoy para cancelar o devolver. El cajero solo ve las suyas de los últimos 10 minutos.
export default function VentasRecientes({ alCerrar, alCambiar }) {
  const dueno = esDueno()
  const [ventas, setVentas] = useState(null)
  const [error, setError] = useState('')
  const [elegida, setElegida] = useState(null)
  const [busqueda, setBusqueda] = useState('')

  async function cargar() {
    try {
      const hoy = new Date()
      hoy.setHours(0, 0, 0, 0)
      const todas = await obtenerVentas({ desde: dueno ? hoy : new Date(Date.now() - DIEZ_MIN) })
      setVentas(dueno ? todas : todas.filter((v) => v.usuarioId === usuarioId()))
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => {
    cargar()
  }, [])

  const filtradas = (ventas || []).filter((v) => !busqueda.trim() || String(v.folio).includes(busqueda.trim().replace(/^#?0*/, '')))

  if (elegida) {
    return (
      <DevolverVenta
        venta={elegida}
        alTerminar={() => alCambiar?.()}
        alCerrar={() => {
          setElegida(null)
          cargar()
        }}
      />
    )
  }

  return (
    <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && alCerrar()}>
      <div className="ventana ventas-recientes">
        <div>
          <h2>Cancelar o devolver</h2>
          <p className="sub">
            {dueno
              ? 'Ventas de hoy. Para una venta de otro día, búscala en Reportes.'
              : 'Tus ventas de los últimos 10 minutos. Para una venta anterior, pídele al dueño.'}
          </p>
        </div>
        {dueno && (
          <input
            className="buscar-folio"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por folio"
            inputMode="numeric"
            autoFocus
          />
        )}
        {error && <p className="error">{error}</p>}
        {!ventas && !error && <p className="sub">Cargando…</p>}
        {ventas && filtradas.length === 0 && <p className="sub centro">No hay ventas para mostrar.</p>}
        <ul className="lista-ventas">
          {filtradas.map((v) => (
            <li key={v.id}>
              <button type="button" disabled={v.cancelada} onClick={() => setElegida(v)}>
                <span className="codigo">#{String(v.folio).padStart(5, '0')}</span>
                <span>
                  {hora(v.fecha)} · {v.partidasOriginales.length} {v.partidasOriginales.length === 1 ? 'producto' : 'productos'}
                  {v.metodoPago === 'fiado' && ' · fiado'}
                </span>
                <span className="num">
                  {v.cancelada ? (
                    <span className="estado anulado">Cancelada</span>
                  ) : (
                    <>
                      {dinero.format(v.total)}
                      {v.devuelto > 0 && <small> (devuelto {dinero.format(v.devuelto)})</small>}
                    </>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="botones">
          <button className="primario" onClick={alCerrar}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  )
}
