import { useState } from 'react'
import { devolverVenta } from '../data/ventas.js'
import { imprimir } from './Impresion.jsx'
import { TicketDevolucion } from './Tickets.jsx'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const formatoKg = (n) => `${Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 })} kg`
const MOTIVOS = ['Se cobró mal', 'El cliente lo regresó', 'Producto dañado o caducado']

// Lo que se regresa de un renglón (si se devuelve todo lo que queda, exactamente lo que falta)
function importeDe(p, cant) {
  const resta = p.cantidad - p.devuelto
  if (!(cant > 0)) return 0
  if (cant >= resta - 0.0005) return Math.round((p.importe - p.importeDevuelto) * 100) / 100
  return Math.round(((p.importe * cant) / p.cantidad) * 100) / 100
}

// Ventana para cancelar una venta completa o devolver algunos productos
export default function DevolverVenta({ venta, clienteNombre, alTerminar, alCerrar }) {
  const lineas = venta.partidasOriginales.filter((p) => p.cantidad - p.devuelto > 0.0005)
  const [cantidades, setCantidades] = useState(() => Object.fromEntries(lineas.map((p) => [p.id, ''])))
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [hecha, setHecha] = useState(null)

  const cant = (p) => Number(String(cantidades[p.id] ?? '').replace(',', '.')) || 0
  const total = lineas.reduce((s, p) => s + importeDe(p, cant(p)), 0)
  const todo = lineas.every((p) => cant(p) >= p.cantidad - p.devuelto - 0.0005)
  const fiado = venta.metodoPago === 'fiado'

  function devolverTodo() {
    setCantidades(Object.fromEntries(lineas.map((p) => [p.id, String(Math.round((p.cantidad - p.devuelto) * 1000) / 1000)])))
  }

  function cambiar(p, valor) {
    setCantidades({ ...cantidades, [p.id]: valor })
  }

  function paso(p, delta) {
    const resta = p.cantidad - p.devuelto
    const nuevo = Math.min(resta, Math.max(0, cant(p) + delta))
    cambiar(p, nuevo ? String(nuevo) : '')
  }

  async function confirmar(e) {
    e.preventDefault()
    setError('')
    for (const p of lineas) {
      const c = cant(p)
      if (c < 0 || c > p.cantidad - p.devuelto + 0.0005) return setError(`De "${p.nombre}" solo puedes devolver hasta lo que queda.`)
      if (p.unidad === 'pieza' && !Number.isInteger(c)) return setError(`De "${p.nombre}" se devuelven piezas completas.`)
    }
    if (total <= 0) return setError('Elige qué productos se devuelven.')
    if (!motivo.trim()) return setError('Elige o escribe el motivo.')
    setGuardando(true)
    try {
      const partidas = lineas.filter((p) => cant(p) > 0).map((p) => ({ partidaId: p.id, cantidad: cant(p) }))
      const r = await devolverVenta(venta.id, partidas, motivo.trim())
      setHecha(r)
      alTerminar?.(r)
    } catch (err) {
      setError(err.message)
    } finally {
      setGuardando(false)
    }
  }

  if (hecha) {
    return (
      <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && alCerrar()}>
        <div className="ventana angosta devolucion-hecha">
          <h2>{hecha.completa ? 'Venta cancelada' : 'Devolución registrada'}</h2>
          {hecha.efectivo > 0 && (
            <div className="entregar">
              <span>Entrega al cliente</span>
              <strong>{dinero.format(hecha.efectivo)}</strong>
              <span>en efectivo</span>
            </div>
          )}
          {hecha.credito > 0 && (
            <p className="sub centro">
              Se descontaron <strong>{dinero.format(hecha.credito)}</strong> de lo que debe {clienteNombre || 'el cliente'}.
            </p>
          )}
          <p className="sub centro">Los productos ya regresaron al inventario.</p>
          <div className="botones-ticket">
            <button onClick={() => imprimir(<TicketDevolucion devolucion={hecha} />)}>Imprimir comprobante</button>
            <button className="primario" autoFocus onClick={alCerrar}>
              Listo
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && !guardando && alCerrar()}>
      <form className="ventana devolver" onSubmit={confirmar}>
        <div>
          <h2>Devolver productos · Venta #{String(venta.folio).padStart(5, '0')}</h2>
          <p className="sub">
            {new Date(venta.fecha).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })} ·{' '}
            {fiado ? `Fiada${clienteNombre ? ` a ${clienteNombre}` : ''}` : 'Pagada en efectivo'} ·{' '}
            {dinero.format(venta.totalOriginal)}
          </p>
        </div>

        <div className="lineas-devolver">
          <div className="encabezado-lineas">
            <span>¿Cuánto se devuelve?</span>
            <button type="button" className="enlace" onClick={devolverTodo}>
              Devolver todo
            </button>
          </div>
          {lineas.map((p) => {
            const resta = p.cantidad - p.devuelto
            return (
              <div key={p.id} className={`linea-devolver${cant(p) > 0 ? ' elegida' : ''}`}>
                <div className="linea-info">
                  <strong>{p.nombre}</strong>
                  <span className="unidad">
                    {p.unidad === 'kg' ? `Vendido ${formatoKg(p.cantidad)}` : `Vendidas ${p.cantidad}`}
                    {p.devuelto > 0 && ` · ya se devolvió ${p.unidad === 'kg' ? formatoKg(p.devuelto) : p.devuelto}`}
                  </span>
                </div>
                {p.unidad === 'kg' ? (
                  <label className="cantidad-kg">
                    <input
                      type="number"
                      min="0"
                      max={resta}
                      step="0.001"
                      inputMode="decimal"
                      placeholder="0"
                      value={cantidades[p.id]}
                      onChange={(e) => cambiar(p, e.target.value)}
                      aria-label={`Kilos de ${p.nombre}`}
                    />
                    <span>de {formatoKg(resta)}</span>
                  </label>
                ) : (
                  <div className="paso" aria-label={`Piezas de ${p.nombre}`}>
                    <button type="button" onClick={() => paso(p, -1)} disabled={cant(p) <= 0} aria-label="Menos">
                      −
                    </button>
                    <span>
                      {cant(p)} <small>de {resta}</small>
                    </span>
                    <button type="button" onClick={() => paso(p, 1)} disabled={cant(p) >= resta} aria-label="Más">
                      +
                    </button>
                  </div>
                )}
                <strong className="linea-importe">{cant(p) > 0 ? dinero.format(importeDe(p, cant(p))) : '—'}</strong>
              </div>
            )
          })}
        </div>

        <div className="motivo-devolver">
          <span>Motivo</span>
          <div className="atajos">
            {MOTIVOS.map((m) => (
              <button type="button" key={m} className={motivo === m ? 'activo' : ''} onClick={() => setMotivo(m)}>
                {m}
              </button>
            ))}
          </div>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="O escribe otro motivo" />
        </div>

        <div className="resumen-devolver">
          <span>{todo ? 'Se cancela la venta completa' : 'Total a devolver'}</span>
          <strong>{dinero.format(total)}</strong>
          <span className="sub">
            {fiado
              ? 'Se descuenta de lo que debe el cliente. Si ya había pagado más, la diferencia se le regresa en efectivo.'
              : 'Se le regresa en efectivo y sale de la caja de hoy.'}
          </span>
        </div>

        {error && <p className="error">{error}</p>}
        <div className="botones">
          <button type="button" onClick={alCerrar} disabled={guardando}>
            No devolver
          </button>
          <button type="submit" className="peligro" disabled={guardando || total <= 0}>
            {guardando ? 'Guardando…' : todo ? 'Cancelar venta' : `Devolver ${dinero.format(total)}`}
          </button>
        </div>
      </form>
    </div>
  )
}
