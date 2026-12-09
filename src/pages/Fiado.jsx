import { useEffect, useMemo, useState } from 'react'
import {
  obtenerClientes,
  guardarCliente,
  eliminarCliente,
  obtenerMovimientos,
  registrarAbono,
  enlaceWhatsApp,
} from '../data/fiado.js'
import { nombreTienda, esDueno } from '../data/sesion.js'
import { imprimir } from '../components/Impresion.jsx'
import { EstadoCuenta } from '../components/Tickets.jsx'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const redondear = (n) => Math.round(n * 100) / 100
const fecha = (f) => new Date(f).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
const fechaHora = (f) =>
  new Date(f).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const VACIO = { nombre: '', telefono: '', limite: '', notas: '' }

export default function Fiado() {
  const [clientes, setClientes] = useState([])
  const [busqueda, setBusqueda] = useState('')
  const [soloConSaldo, setSoloConSaldo] = useState(true)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')

  const [abierto, setAbierto] = useState(null) // cliente cuya cuenta se está viendo
  const [movimientos, setMovimientos] = useState([])
  const [abono, setAbono] = useState(null) // { monto, nota }
  const [errorAbono, setErrorAbono] = useState('')
  const [guardando, setGuardando] = useState(false)

  const [form, setForm] = useState(null) // alta o edición de cliente
  const [errorForm, setErrorForm] = useState('')

  async function recargar() {
    try {
      const lista = await obtenerClientes()
      setClientes(lista)
      return lista
    } catch (e) {
      setError(`No se pudieron cargar los clientes: ${e.message}`)
      return []
    } finally {
      setCargando(false)
    }
  }

  useEffect(() => {
    recargar()
  }, [])

  const totalPorCobrar = redondear(clientes.reduce((s, c) => s + Math.max(c.saldo, 0), 0))
  const conSaldo = clientes.filter((c) => c.saldo > 0)
  const rebasados = conSaldo.filter((c) => c.limite > 0 && c.saldo > c.limite).length

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return clientes
      .filter((c) => (soloConSaldo && !q ? c.saldo > 0 : true))
      .filter((c) => !q || c.nombre.toLowerCase().includes(q) || c.telefono.includes(q))
      .sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre, 'es'))
  }, [clientes, busqueda, soloConSaldo])

  async function abrirCuenta(cliente) {
    setAbierto(cliente)
    setAbono(null)
    setErrorAbono('')
    setMovimientos([])
    try {
      setMovimientos(await obtenerMovimientos(cliente.id))
    } catch (e) {
      setErrorAbono(`No se pudo cargar el historial: ${e.message}`)
    }
  }

  async function confirmarAbono(e) {
    e.preventDefault()
    const monto = redondear(Number(abono.monto))
    if (!(monto > 0)) return setErrorAbono('Escribe cuánto abona el cliente.')
    if (monto > abierto.saldo) return setErrorAbono(`El abono no puede ser mayor que lo que debe (${dinero.format(abierto.saldo)}).`)
    setGuardando(true)
    setErrorAbono('')
    try {
      await registrarAbono({ clienteId: abierto.id, monto, nota: abono.nota })
      const lista = await recargar()
      const actualizado = lista.find((c) => c.id === abierto.id) || abierto
      setAbierto(actualizado)
      setMovimientos(await obtenerMovimientos(abierto.id))
      setAbono(null)
    } catch (err) {
      setErrorAbono(err.message)
    } finally {
      setGuardando(false)
    }
  }

  function abrirForm(cliente) {
    setErrorForm('')
    setForm(
      cliente
        ? { ...cliente, limite: cliente.limite ? String(cliente.limite) : '' }
        : { ...VACIO },
    )
  }

  async function guardarForm(e) {
    e.preventDefault()
    if (!form.nombre.trim()) return setErrorForm('Escribe el nombre del cliente.')
    if (form.limite !== '' && !(Number(form.limite) >= 0)) return setErrorForm('El límite debe ser un número.')
    try {
      const guardado = await guardarCliente(form)
      await recargar()
      setForm(null)
      if (abierto && abierto.id === guardado.id) setAbierto(guardado)
    } catch (err) {
      setErrorForm(err.message)
    }
  }

  async function borrarCliente() {
    if (!window.confirm(`¿Eliminar a ${form.nombre}? Se borrará también su historial de fiado.`)) return
    try {
      await eliminarCliente(form.id)
      setForm(null)
      setAbierto(null)
      await recargar()
    } catch (err) {
      setErrorForm(err.message)
    }
  }

  const whatsapp = abierto && abierto.saldo > 0 ? enlaceWhatsApp(abierto, nombreTienda(), dinero.format(abierto.saldo)) : null

  return (
    <section>
      <div className="encabezado">
        <div>
          <h1>Fiado</h1>
          <p className="sub">Lo que te deben tus clientes y sus abonos.</p>
        </div>
        <button className="primario" onClick={() => abrirForm(null)}>
          + Nuevo cliente
        </button>
      </div>

      <div className="kpis kpis-fiado">
        <div className="kpi destacado">
          <span>Total por cobrar</span>
          <strong>{dinero.format(totalPorCobrar)}</strong>
          <small>
            {conSaldo.length} {conSaldo.length === 1 ? 'cliente debe' : 'clientes deben'}
          </small>
        </div>
        <div className="kpi">
          <span>Clientes registrados</span>
          <strong>{clientes.length}</strong>
        </div>
        <div className="kpi">
          <span>Rebasan su límite</span>
          <strong className={rebasados ? 'texto-peligro' : ''}>{rebasados}</strong>
        </div>
      </div>

      <input
        className="buscador"
        placeholder="Buscar cliente por nombre o teléfono…"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
      />
      <label className="interruptor">
        <input type="checkbox" checked={soloConSaldo} onChange={(e) => setSoloConSaldo(e.target.checked)} />
        Mostrar solo clientes que deben
      </label>

      {error && <p className="error">{error}</p>}

      {cargando ? (
        <div className="vacio">Cargando clientes…</div>
      ) : visibles.length === 0 ? (
        <div className="vacio">
          {clientes.length === 0
            ? 'Aún no tienes clientes de fiado. Agrégalos con "+ Nuevo cliente" o desde la Caja al cobrar con la opción Fiado.'
            : soloConSaldo && !busqueda
              ? 'Nadie te debe en este momento.'
              : 'Ningún cliente coincide con la búsqueda.'}
        </div>
      ) : (
        <table className="tabla tarjetas">
          <thead>
            <tr>
              <th>Cliente</th>
              <th className="num">Debe</th>
              <th>Último abono</th>
              <th>Límite</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((c) => {
              const rebasa = c.limite > 0 && c.saldo > c.limite
              return (
                <tr key={c.id} className="clicable" onClick={() => abrirCuenta(c)}>
                  <td className="celda-titulo">
                    {c.nombre}
                    {c.telefono && <div className="unidad">{c.telefono}</div>}
                  </td>
                  <td className="num" data-label="Debe">
                    <strong className={rebasa ? 'texto-peligro' : ''}>{dinero.format(c.saldo)}</strong>
                  </td>
                  <td data-label="Último abono">{c.ultimoAbono ? fecha(c.ultimoAbono) : 'Sin abonos'}</td>
                  <td data-label="Límite">
                    {c.limite ? (
                      <span className={`estado ${rebasa ? 'agotado' : 'ok'}`}>{dinero.format(c.limite)}</span>
                    ) : (
                      <span className="unidad">Sin límite</span>
                    )}
                  </td>
                  <td className="acciones">
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        abrirCuenta(c)
                      }}
                    >
                      Ver cuenta
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      {/* Cuenta del cliente */}
      {abierto && !form && (
        <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && setAbierto(null)}>
          <div className="ventana">
            <div className="cuenta-encabezado">
              <div>
                <h2>{abierto.nombre}</h2>
                <p className="sub">
                  {abierto.telefono || 'Sin teléfono'}
                  {abierto.limite ? ` · Límite ${dinero.format(abierto.limite)}` : ''}
                </p>
              </div>
              {esDueno() && (
                <button className="enlace" onClick={() => abrirForm(abierto)}>
                  Editar
                </button>
              )}
            </div>

            <div className="saldo-cuenta">
              <span>Debe</span>
              <strong>{dinero.format(abierto.saldo)}</strong>
            </div>

            {abono ? (
              <form className="form-abono" onSubmit={confirmarAbono}>
                <label>
                  ¿Cuánto abona?
                  <input
                    autoFocus
                    type="number"
                    min="0"
                    step="0.5"
                    value={abono.monto}
                    onChange={(e) => setAbono({ ...abono, monto: e.target.value })}
                  />
                </label>
                <div className="atajos">
                  <button type="button" onClick={() => setAbono({ ...abono, monto: String(abierto.saldo) })}>
                    Todo
                  </button>
                  {[50, 100, 200, 500]
                    .filter((m) => m < abierto.saldo)
                    .map((m) => (
                      <button type="button" key={m} onClick={() => setAbono({ ...abono, monto: String(m) })}>
                        ${m}
                      </button>
                    ))}
                </div>
                <label>
                  Nota <small>(opcional)</small>
                  <input value={abono.nota} onChange={(e) => setAbono({ ...abono, nota: e.target.value })} />
                </label>
                {Number(abono.monto) > 0 && Number(abono.monto) <= abierto.saldo && (
                  <p className="sub">
                    Después del abono quedará debiendo{' '}
                    <strong>{dinero.format(redondear(abierto.saldo - Number(abono.monto)))}</strong>.
                  </p>
                )}
                {errorAbono && <p className="error">{errorAbono}</p>}
                <div className="botones">
                  <button type="button" onClick={() => setAbono(null)}>
                    Cancelar
                  </button>
                  <button type="submit" className="primario" disabled={guardando}>
                    {guardando ? 'Guardando…' : 'Registrar abono'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="botones izquierda">
                <button className="primario" disabled={abierto.saldo <= 0} onClick={() => setAbono({ monto: '', nota: '' })}>
                  Registrar abono
                </button>
                {whatsapp && (
                  <a className="boton-whatsapp" href={whatsapp} target="_blank" rel="noreferrer">
                    Recordatorio por WhatsApp
                  </a>
                )}
                <button onClick={() => imprimir(<EstadoCuenta cliente={abierto} movimientos={movimientos} />)}>
                  Imprimir estado de cuenta
                </button>
              </div>
            )}
            {!abono && errorAbono && <p className="error">{errorAbono}</p>}

            <div>
              <h3 className="titulo-historial">Historial</h3>
              {movimientos.length === 0 ? (
                <p className="sub">Sin movimientos todavía.</p>
              ) : (
                <ul className="movimientos">
                  {movimientos.map((m) => (
                    <li key={m.id}>
                      <div>
                        <div>{m.tipo === 'cargo' ? m.nota || 'Venta fiada' : m.tipo === 'devolucion' ? m.nota || 'Devolución' : `Abono${m.nota ? ` · ${m.nota}` : ''}`}</div>
                        <div className="unidad">{fechaHora(m.fecha)}</div>
                      </div>
                      <strong className={m.tipo === 'cargo' ? 'monto-cargo' : 'monto-abono'}>
                        {m.tipo === 'cargo' ? '+' : '−'}
                        {dinero.format(m.monto)}
                      </strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="botones">
              <button onClick={() => setAbierto(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {/* Alta o edición de cliente */}
      {form && (
        <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && setForm(null)}>
          <form className="ventana angosta" onSubmit={guardarForm}>
            <h2>{form.id ? 'Editar cliente' : 'Nuevo cliente'}</h2>
            <label>
              Nombre *
              <input autoFocus value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej. Doña Rosa" />
            </label>
            <label>
              Teléfono <small>(para recordatorios por WhatsApp)</small>
              <input type="tel" value={form.telefono} onChange={(e) => setForm({ ...form, telefono: e.target.value })} placeholder="10 dígitos" />
            </label>
            <label>
              Límite de crédito <small>(opcional)</small>
              <input
                type="number"
                min="0"
                step="1"
                value={form.limite}
                onChange={(e) => setForm({ ...form, limite: e.target.value })}
                placeholder="Sin límite"
              />
            </label>
            <label>
              Notas <small>(opcional)</small>
              <input value={form.notas} onChange={(e) => setForm({ ...form, notas: e.target.value })} placeholder="Ej. Paga los viernes" />
            </label>
            {errorForm && <p className="error">{errorForm}</p>}
            <div className="botones">
              {form.id && (
                <button type="button" className="peligro boton-izquierda" onClick={borrarCliente} disabled={form.saldo > 0} title={form.saldo > 0 ? 'Solo se puede eliminar un cliente sin adeudo' : ''}>
                  Eliminar
                </button>
              )}
              <button type="button" onClick={() => setForm(null)}>
                Cancelar
              </button>
              <button type="submit" className="primario">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
