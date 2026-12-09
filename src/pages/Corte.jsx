import { useEffect, useState } from 'react'
import {
  obtenerResumenCaja,
  obtenerMovimientosCaja,
  registrarMovimientoCaja,
  eliminarMovimientoCaja,
  registrarCorte,
  obtenerCortes,
  anularCorte,
  obtenerCajaAbiertaDesde,
} from '../data/corte.js'
import { nombreTienda, esDueno } from '../data/sesion.js'
import { imprimir } from '../components/Impresion.jsx'
import { TicketCorte } from '../components/Tickets.jsx'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const redondear = (x) => Math.round(x * 100) / 100
const fechaHora = (f) =>
  new Date(f).toLocaleString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const hora = (f) => new Date(f).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

// Billetes y monedas de México. La clave se guarda en el corte.
const BILLETES = [
  { clave: 'b1000', valor: 1000, nombre: '$1,000' },
  { clave: 'b500', valor: 500, nombre: '$500' },
  { clave: 'b200', valor: 200, nombre: '$200' },
  { clave: 'b100', valor: 100, nombre: '$100' },
  { clave: 'b50', valor: 50, nombre: '$50' },
  { clave: 'b20', valor: 20, nombre: '$20' },
]
const MONEDAS = [
  { clave: 'm20', valor: 20, nombre: '$20' },
  { clave: 'm10', valor: 10, nombre: '$10' },
  { clave: 'm5', valor: 5, nombre: '$5' },
  { clave: 'm2', valor: 2, nombre: '$2' },
  { clave: 'm1', valor: 1, nombre: '$1' },
  { clave: 'm050', valor: 0.5, nombre: '50¢' },
]
const DENOMINACIONES = [...BILLETES, ...MONEDAS]

const CONCEPTOS = {
  salida: ['Pago a proveedor', 'Gasto de la tienda', 'Retiro del dueño'],
  entrada: ['Cambio (morralla)', 'Dinero que se agregó'],
}

function sumarConteo(conteo) {
  return redondear(DENOMINACIONES.reduce((s, d) => s + (Number(conteo[d.clave]) || 0) * d.valor, 0))
}

// "Cuadra", "Sobran $x" o "Faltan $x"
function diferenciaTexto(d) {
  if (Math.abs(d) < 0.005) return { texto: 'Cuadra', clase: 'ok' }
  if (d > 0) return { texto: `Sobran ${dinero.format(d)}`, clase: 'bajo' }
  return { texto: `Faltan ${dinero.format(-d)}`, clase: 'agotado' }
}

function Desglose({ datos }) {
  return (
    <ul className="desglose">
      <li>
        <span>Fondo inicial</span>
        <strong>{dinero.format(datos.fondoInicial)}</strong>
      </li>
      <li>
        <span>Ventas en efectivo</span>
        <strong>+ {dinero.format(datos.ventasEfectivo)}</strong>
      </li>
      <li>
        <span>Abonos de fiado</span>
        <strong>+ {dinero.format(datos.abonos)}</strong>
      </li>
      <li>
        <span>Entradas de efectivo</span>
        <strong>+ {dinero.format(datos.entradas)}</strong>
      </li>
      <li>
        <span>Salidas de efectivo</span>
        <strong className="texto-peligro">− {dinero.format(datos.salidas)}</strong>
      </li>
      {datos.devoluciones > 0 && (
        <li>
          <span>Devoluciones a clientes</span>
          <strong className="texto-peligro">− {dinero.format(datos.devoluciones)}</strong>
        </li>
      )}
      <li className="desglose-total">
        <span>Debe haber en caja</span>
        <strong>{dinero.format(datos.esperado)}</strong>
      </li>
      {datos.ventasFiado > 0 && (
        <li className="desglose-nota">
          <span>Ventas fiadas (no entran a la caja)</span>
          <span>{dinero.format(datos.ventasFiado)}</span>
        </li>
      )}
    </ul>
  )
}

export default function Corte({ soloConsulta = false }) {
  const dueno = esDueno()
  const [resumen, setResumen] = useState(null)
  const [desde, setDesde] = useState(null) // para el cajero, que no ve el resumen
  const [movimientos, setMovimientos] = useState([])
  const [cortes, setCortes] = useState([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')

  const [mov, setMov] = useState(null) // { tipo, monto, concepto }
  const [errorMov, setErrorMov] = useState('')

  const [cierre, setCierre] = useState(null) // { conteo, fondo, notas }
  const [errorCierre, setErrorCierre] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [hecho, setHecho] = useState(null) // corte recién cerrado
  const [detalle, setDetalle] = useState(null) // corte anterior que se está viendo

  async function recargar() {
    setError('')
    try {
      if (!dueno) {
        // El cajero solo registra salidas y entradas; el corte lo hace el dueño
        const d = await obtenerCajaAbiertaDesde()
        setDesde(d)
        setMovimientos(await obtenerMovimientosCaja(d))
        return
      }
      const r = await obtenerResumenCaja()
      const [m, c] = await Promise.all([obtenerMovimientosCaja(r.desde), obtenerCortes()])
      setResumen(r)
      setDesde(r.desde)
      setMovimientos(m)
      setCortes(c)
    } catch (e) {
      setError(`No se pudo cargar la caja: ${e.message}`)
    } finally {
      setCargando(false)
    }
  }

  useEffect(() => {
    recargar()
  }, [])

  async function guardarMovimiento(e) {
    e.preventDefault()
    const monto = redondear(Number(mov.monto))
    if (!(monto > 0)) return setErrorMov('Escribe el monto.')
    if (!mov.concepto.trim()) return setErrorMov('Escribe para qué fue el dinero.')
    setGuardando(true)
    setErrorMov('')
    try {
      await registrarMovimientoCaja({ tipo: mov.tipo, monto, concepto: mov.concepto })
      setMov(null)
      await recargar()
    } catch (err) {
      setErrorMov(err.message)
    } finally {
      setGuardando(false)
    }
  }

  async function borrarMovimiento(m) {
    if (!window.confirm(`¿Borrar "${m.concepto}" por ${dinero.format(m.monto)}?`)) return
    try {
      await eliminarMovimientoCaja(m.id)
      await recargar()
    } catch (err) {
      setError(err.message)
    }
  }

  function abrirCierre() {
    setErrorCierre('')
    setCierre({ conteo: {}, fondo: String(resumen?.fondoInicial || ''), notas: '' })
  }

  const contado = cierre ? sumarConteo(cierre.conteo) : 0
  const fondo = cierre ? redondear(Number(cierre.fondo) || 0) : 0
  const diferencia = resumen ? redondear(contado - resumen.esperado) : 0

  async function cerrarCaja(e) {
    e.preventDefault()
    if (fondo < 0) return setErrorCierre('El fondo no puede ser negativo.')
    if (fondo > contado) return setErrorCierre('El fondo que se queda no puede ser mayor a lo que contaste.')
    if (contado === 0 && !window.confirm('Contaste $0.00 en caja. ¿Hacer el corte así?')) return
    setGuardando(true)
    setErrorCierre('')
    try {
      const conteo = Object.fromEntries(
        DENOMINACIONES.filter((d) => Number(cierre.conteo[d.clave]) > 0).map((d) => [d.clave, Number(cierre.conteo[d.clave])]),
      )
      const corte = await registrarCorte({ contado, fondoSiguiente: fondo, conteo, notas: cierre.notas })
      setCierre(null)
      setHecho(corte)
      await recargar()
    } catch (err) {
      setErrorCierre(err.message)
    } finally {
      setGuardando(false)
    }
  }

  // Solo se puede anular el último corte que no esté anulado
  const ultimoVigente = cortes.find((c) => !c.anulado)

  async function anular(corte, motivo) {
    await anularCorte(corte.id, motivo)
    setHecho(null)
    setDetalle(null)
    await recargar()
  }

  const cambiarCantidad = (clave, valor) =>
    setCierre({ ...cierre, conteo: { ...cierre.conteo, [clave]: valor.replace(/\D/g, '') } })

  if (cargando) return <div className="vacio">Cargando la caja…</div>

  const listaMovimientos =
    movimientos.length === 0 ? (
      <p className="sub">
        Sin movimientos. Si pagas a un proveedor o sacas dinero de la caja, regístralo aquí para que el corte cuadre.
      </p>
    ) : (
      <ul className="movimientos">
        {movimientos.map((m) => (
          <li key={m.id}>
            <div>
              <div>{m.concepto}</div>
              <div className="unidad">
                {m.tipo === 'salida' ? 'Salida' : 'Entrada'} · {hora(m.fecha)}
              </div>
            </div>
            <div className="mov-derecha">
              <strong className={m.tipo === 'salida' ? 'texto-peligro' : 'monto-abono'}>
                {m.tipo === 'salida' ? '−' : '+'}
                {dinero.format(m.monto)}
              </strong>
              {dueno && !soloConsulta && (
                <button className="enlace" onClick={() => borrarMovimiento(m)} title="Borrar">
                  Borrar
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    )

  const ventanaMovimiento = mov && (
    <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && setMov(null)}>
      <form className="ventana angosta" onSubmit={guardarMovimiento}>
        <h2>{mov.tipo === 'salida' ? 'Sacar dinero de la caja' : 'Meter dinero a la caja'}</h2>
        <div className="pestanas">
          <button type="button" className={mov.tipo === 'salida' ? 'activo' : ''} onClick={() => setMov({ ...mov, tipo: 'salida' })}>
            Salida
          </button>
          <button type="button" className={mov.tipo === 'entrada' ? 'activo' : ''} onClick={() => setMov({ ...mov, tipo: 'entrada' })}>
            Entrada
          </button>
        </div>
        <label>
          Monto
          <input
            autoFocus
            type="number"
            min="0"
            step="0.5"
            inputMode="decimal"
            value={mov.monto}
            onChange={(e) => setMov({ ...mov, monto: e.target.value })}
          />
        </label>
        <label>
          ¿Para qué fue?
          <input
            value={mov.concepto}
            onChange={(e) => setMov({ ...mov, concepto: e.target.value })}
            placeholder={mov.tipo === 'salida' ? 'Ej. Chofer de Sabritas' : 'Ej. Morralla para cambio'}
          />
        </label>
        <div className="atajos">
          {CONCEPTOS[mov.tipo].map((c) => (
            <button type="button" key={c} onClick={() => setMov({ ...mov, concepto: c })}>
              {c}
            </button>
          ))}
        </div>
        {!dueno && <p className="sub">Una vez registrado, solo el dueño lo puede borrar.</p>}
        {errorMov && <p className="error">{errorMov}</p>}
        <div className="botones">
          <button type="button" onClick={() => setMov(null)}>
            Cancelar
          </button>
          <button type="submit" className="primario" disabled={guardando}>
            {guardando ? 'Guardando…' : mov.tipo === 'salida' ? 'Registrar salida' : 'Registrar entrada'}
          </button>
        </div>
      </form>
    </div>
  )

  // Vista del cajero: solo salidas y entradas de efectivo
  if (!dueno) {
    return (
      <section>
        <div className="encabezado">
          <div>
            <h1>Salidas y entradas de efectivo</h1>
            <p className="sub">
              El corte de caja lo hace el dueño.{desde ? ` Caja abierta desde el ${fechaHora(desde)}` : ''}
            </p>
          </div>
          {!soloConsulta && (
            <div className="acciones-encabezado">
              <button className="primario" onClick={() => setMov({ tipo: 'salida', monto: '', concepto: '' })}>
                Registrar salida o entrada
              </button>
            </div>
          )}
        </div>
        {error && <p className="error">{error}</p>}
        <div className="tarjeta">{listaMovimientos}</div>
        {ventanaMovimiento}
      </section>
    )
  }

  return (
    <section>
      <div className="encabezado">
        <div>
          <h1>Corte de caja</h1>
          <p className="sub">{resumen ? `Caja abierta desde el ${fechaHora(resumen.desde)}` : 'Cuenta el efectivo y cierra la caja.'}</p>
        </div>
        {!soloConsulta && resumen && (
          <div className="acciones-encabezado">
            <button onClick={() => setMov({ tipo: 'salida', monto: '', concepto: '' })}>Registrar salida o entrada</button>
            <button className="primario" onClick={abrirCierre}>
              Hacer corte
            </button>
          </div>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {resumen && (
        <div className="corte-resumen">
          <div className="tarjeta corte-esperado">
            <span>Debe haber en caja ahora</span>
            <strong>{dinero.format(resumen.esperado)}</strong>
            <small>
              {resumen.numVentas} {resumen.numVentas === 1 ? 'venta' : 'ventas'} desde las {hora(resumen.desde)}
            </small>
          </div>
          <div className="tarjeta">
            <h3>Cómo se calcula</h3>
            <Desglose datos={resumen} />
          </div>
          <div className="tarjeta">
            <h3>Entradas y salidas de efectivo</h3>
            {listaMovimientos}
          </div>
        </div>
      )}

      <h2 className="titulo-seccion">Cortes anteriores</h2>
      {cortes.length === 0 ? (
        <div className="vacio">Aún no has hecho ningún corte. Al final del día (o de cada turno) usa "Hacer corte".</div>
      ) : (
        <table className="tabla tarjetas">
          <thead>
            <tr>
              <th>Corte</th>
              <th className="num">Debía haber</th>
              <th className="num">Se contó</th>
              <th>Resultado</th>
              <th className="num">Se retiró</th>
            </tr>
          </thead>
          <tbody>
            {cortes.map((c) => {
              const d = c.anulado ? { texto: 'Anulado', clase: 'anulado' } : diferenciaTexto(c.diferencia)
              return (
                <tr key={c.id} className={`clicable${c.anulado ? ' fila-anulada' : ''}`} onClick={() => setDetalle(c)}>
                  <td className="celda-titulo">
                    #{c.folio} · {fechaHora(c.hasta)}
                  </td>
                  <td className="num" data-label="Debía haber">
                    {dinero.format(c.esperado)}
                  </td>
                  <td className="num" data-label="Se contó">
                    {dinero.format(c.contado)}
                  </td>
                  <td data-label="Resultado">
                    <span className={`estado ${d.clase}`}>{d.texto}</span>
                  </td>
                  <td className="num" data-label="Se retiró">
                    {dinero.format(c.retiro)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      {/* Registrar salida o entrada de efectivo */}
      {ventanaMovimiento}

      {/* Hacer el corte: contar billetes y monedas */}
      {cierre && resumen && (
        <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && setCierre(null)}>
          <form className="ventana ancha" onSubmit={cerrarCaja}>
            <div>
              <h2>Hacer corte</h2>
              <p className="sub">Cuenta cuántos billetes y monedas hay de cada uno. La app hace la suma.</p>
            </div>

            <div className="conteo">
              {[
                ['Billetes', BILLETES],
                ['Monedas', MONEDAS],
              ].map(([titulo, lista]) => (
                <fieldset key={titulo}>
                  <legend>{titulo}</legend>
                  {lista.map((d) => {
                    const cant = Number(cierre.conteo[d.clave]) || 0
                    return (
                      <label key={d.clave} className="fila-conteo">
                        <span className="denominacion">{d.nombre}</span>
                        <span className="por">×</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="0"
                          value={cierre.conteo[d.clave] || ''}
                          onChange={(e) => cambiarCantidad(d.clave, e.target.value)}
                          aria-label={`Cantidad de ${titulo.toLowerCase()} de ${d.nombre}`}
                        />
                        <span className="subtotal">{cant ? dinero.format(cant * d.valor) : ''}</span>
                      </label>
                    )
                  })}
                </fieldset>
              ))}
            </div>

            <div className="cuadre">
              <div>
                <span>Debe haber</span>
                <strong>{dinero.format(resumen.esperado)}</strong>
              </div>
              <div>
                <span>Contaste</span>
                <strong>{dinero.format(contado)}</strong>
              </div>
              <div>
                <span>Resultado</span>
                <strong className={`resultado ${diferenciaTexto(diferencia).clase}`}>{diferenciaTexto(diferencia).texto}</strong>
              </div>
            </div>

            <div className="dos-columnas">
              <label>
                Fondo que se queda en caja
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="decimal"
                  value={cierre.fondo}
                  onChange={(e) => setCierre({ ...cierre, fondo: e.target.value })}
                  placeholder="0"
                />
                <small>Para dar cambio en el siguiente turno. Se retiran {dinero.format(Math.max(redondear(contado - fondo), 0))}.</small>
              </label>
              <label>
                Notas <small>(opcional)</small>
                <input
                  value={cierre.notas}
                  onChange={(e) => setCierre({ ...cierre, notas: e.target.value })}
                  placeholder="Ej. Faltante por cambio mal dado"
                />
              </label>
            </div>

            {errorCierre && <p className="error">{errorCierre}</p>}
            <div className="botones">
              <button type="button" onClick={() => setCierre(null)}>
                Cancelar
              </button>
              <button type="submit" className="primario" disabled={guardando}>
                {guardando ? 'Cerrando…' : 'Cerrar caja'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Comprobante del corte (recién hecho o anterior) */}
      {(hecho || detalle) && (
        <ComprobanteCorte
          corte={hecho || detalle}
          nuevo={Boolean(hecho)}
          puedeAnular={!soloConsulta && ultimoVigente?.id === (hecho || detalle).id}
          alAnular={(motivo) => anular(hecho || detalle, motivo)}
          alCerrar={() => {
            setHecho(null)
            setDetalle(null)
          }}
        />
      )}
    </section>
  )
}

function ComprobanteCorte({ corte, nuevo, puedeAnular, alAnular, alCerrar }) {
  const d = diferenciaTexto(corte.diferencia)
  const [anulando, setAnulando] = useState(null) // motivo que se está escribiendo
  const [errorAnular, setErrorAnular] = useState('')
  const [trabajando, setTrabajando] = useState(false)

  async function confirmarAnular(e) {
    e.preventDefault()
    if (!anulando.trim()) return setErrorAnular('Escribe por qué se anula.')
    setTrabajando(true)
    setErrorAnular('')
    try {
      await alAnular(anulando.trim())
    } catch (err) {
      setErrorAnular(err.message)
      setTrabajando(false)
    }
  }

  const piezas = DENOMINACIONES.filter((x) => corte.conteo && corte.conteo[x.clave])
  return (
    <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && alCerrar()}>
      <div className="ventana ticket">
        <div className="centro">
          <strong>{nombreTienda().toUpperCase()}</strong>
          <div>Corte de caja #{corte.folio}</div>
          <div>
            {fechaHora(corte.desde)} – {hora(corte.hasta)}
          </div>
        </div>
        {corte.anulado && (
          <p className="aviso-anulado">
            <strong>Corte anulado.</strong> {corte.motivoAnulacion}
          </p>
        )}
        <hr />
        <Desglose datos={corte} />
        <hr />
        <div className="linea-ticket">
          <span>Se contó</span>
          <strong>{dinero.format(corte.contado)}</strong>
        </div>
        <div className="linea-ticket">
          <span>Resultado</span>
          <strong className={`resultado ${d.clase}`}>{d.texto}</strong>
        </div>
        <div className="linea-ticket">
          <span>Fondo que se quedó</span>
          <span>{dinero.format(corte.fondoSiguiente)}</span>
        </div>
        <div className="linea-ticket">
          <span>Se retiró</span>
          <strong>{dinero.format(corte.retiro)}</strong>
        </div>
        {piezas.length > 0 && (
          <>
            <hr />
            {piezas.map((x) => (
              <div className="linea-ticket" key={x.clave}>
                <span>
                  {corte.conteo[x.clave]} × {x.clave.startsWith('m') ? 'moneda' : 'billete'} {x.nombre}
                </span>
                <span>{dinero.format(corte.conteo[x.clave] * x.valor)}</span>
              </div>
            ))}
          </>
        )}
        {corte.notas && (
          <>
            <hr />
            <div>Notas: {corte.notas}</div>
          </>
        )}
        <hr />
        <div className="centro unidad">Orbe Tienda</div>
        {anulando !== null ? (
          <form className="form-anular" onSubmit={confirmarAnular}>
            <label>
              ¿Por qué se anula?
              <input
                autoFocus
                value={anulando}
                onChange={(e) => setAnulando(e.target.value)}
                placeholder="Ej. Se contó mal el dinero"
              />
            </label>
            <p className="sub">La caja se vuelve a abrir para que hagas el corte de nuevo. Este corte queda marcado como anulado.</p>
            {errorAnular && <p className="error">{errorAnular}</p>}
            <div className="botones-ticket">
              <button type="button" onClick={() => setAnulando(null)}>
                No anular
              </button>
              <button type="submit" className="peligro" disabled={trabajando}>
                {trabajando ? 'Anulando…' : 'Anular corte'}
              </button>
            </div>
          </form>
        ) : (
          <div className="botones-ticket">
            {puedeAnular && (
              <button className="peligro" onClick={() => setAnulando('')}>
                Anular
              </button>
            )}
            {!corte.anulado && <button onClick={() => imprimir(<TicketCorte corte={corte} />)}>Imprimir</button>}
            <button className="primario" onClick={alCerrar} autoFocus>
              {nuevo ? 'Listo' : 'Cerrar'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
