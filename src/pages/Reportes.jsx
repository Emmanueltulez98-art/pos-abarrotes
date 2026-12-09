import { useEffect, useMemo, useState } from 'react'
import { imprimir } from '../components/Impresion.jsx'
import { TicketVenta } from '../components/Tickets.jsx'
import { obtenerProductos } from '../data/productos.js'
import { obtenerVentas } from '../data/ventas.js'
import { obtenerAbonos } from '../data/fiado.js'
import { cargarDatosDemo, borrarDatosDemo } from '../data/demo.js'
import { nombresUsuarios } from '../data/usuarios.js'
import DevolverVenta from '../components/DevolverVenta.jsx'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const dineroCorto = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 })
const porcentaje = (x) => `${Math.round(x * 100)}%`
const formatoKg = (n) => `${Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 })} kg`

const PERIODOS = [
  { id: 'hoy', nombre: 'Hoy' },
  { id: 'ayer', nombre: 'Ayer' },
  { id: '7', nombre: 'Últimos 7 días' },
  { id: '30', nombre: 'Últimos 30 días' },
  { id: 'mes', nombre: 'Este mes' },
]

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

// Ganancia de un renglón ya sin lo devuelto (null si el producto no tenía costo al venderse)
function gananciaDe(p) {
  return p.costo === null || p.costo === undefined ? null : p.importe - p.costo * p.cantidad
}
const gananciaVenta = (v) => v.partidas.reduce((s, p) => s + (gananciaDe(p) ?? 0), 0)

// Devuelve [inicio, fin) del periodo elegido
function rango(id) {
  const a = new Date()
  const dia = (desplazamiento) => new Date(a.getFullYear(), a.getMonth(), a.getDate() + desplazamiento)
  switch (id) {
    case 'ayer': return [dia(-1), dia(0)]
    case '7': return [dia(-6), dia(1)]
    case '30': return [dia(-29), dia(1)]
    case 'mes': return [new Date(a.getFullYear(), a.getMonth(), 1), dia(1)]
    default: return [dia(0), dia(1)]
  }
}

export default function Reportes({ soloConsulta = false }) {
  const [productos, setProductos] = useState([])
  const [ventas, setVentas] = useState([])
  const [abonos, setAbonos] = useState([])
  const [periodo, setPeriodo] = useState('hoy')
  const [abierta, setAbierta] = useState(null)
  const [cajeros, setCajeros] = useState({}) // user_id -> nombre
  const [devolviendo, setDevolviendo] = useState(null)
  const [grafica, setGrafica] = useState('ventas') // 'ventas' o 'ganancia'
  const [mensaje, setMensaje] = useState('')

  const [cargando, setCargando] = useState(false)

  async function recargar() {
    const [desde, hasta] = rango(periodo)
    setCargando(true)
    try {
      setProductos(await obtenerProductos())
      setVentas(await obtenerVentas({ desde, hasta }))
      setAbonos(await obtenerAbonos({ desde, hasta }).catch(() => []))
    } catch (e) {
      setMensaje(`No se pudieron cargar los datos: ${e.message}`)
    } finally {
      setCargando(false)
    }
  }

  useEffect(() => {
    nombresUsuarios().then(setCajeros)
  }, [])

  useEffect(() => {
    recargar()
  }, [periodo]) // eslint-disable-line react-hooks/exhaustive-deps

  const [inicio, fin] = rango(periodo)
  const unDia = periodo === 'hoy' || periodo === 'ayer'

  const datos = useMemo(() => {
    const lista = ventas
      .filter((v) => {
        const f = new Date(v.fecha)
        return f >= inicio && f < fin
      })
      .sort((a, b) => b.fecha.localeCompare(a.fecha))
    // Para los números no cuentan las ventas canceladas (y las demás ya vienen sin lo devuelto)
    const delPeriodo = lista.filter((v) => !v.cancelada)

    const total = delPeriodo.reduce((s, v) => s + v.total, 0)
    const articulos = delPeriodo.reduce(
      (s, v) => s + v.partidas.reduce((t, p) => t + (p.unidad === 'kg' ? 1 : p.cantidad), 0),
      0,
    )

    // Serie para la gráfica: por hora (un día) o por día (varios días)
    let serie = []
    if (unDia) {
      const porHora = {}
      const ganHora = {}
      for (const v of delPeriodo) {
        const h = new Date(v.fecha).getHours()
        porHora[h] = (porHora[h] || 0) + v.total
        ganHora[h] = (ganHora[h] || 0) + gananciaVenta(v)
      }
      for (let h = 7; h <= 21; h++) {
        serie.push({ etiqueta: `${h}h`, detalle: `${h}:00 – ${h}:59`, valor: porHora[h] || 0, ganancia: ganHora[h] || 0 })
      }
    } else {
      const porDia = {}
      const ganDia = {}
      for (const v of delPeriodo) {
        const f = new Date(v.fecha)
        const clave = `${f.getFullYear()}-${f.getMonth()}-${f.getDate()}`
        porDia[clave] = (porDia[clave] || 0) + v.total
        ganDia[clave] = (ganDia[clave] || 0) + gananciaVenta(v)
      }
      for (let d = new Date(inicio); d < fin; d.setDate(d.getDate() + 1)) {
        const clave = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
        serie.push({
          etiqueta: `${d.getDate()}`,
          detalle: `${DIAS[d.getDay()]} ${d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}`,
          valor: porDia[clave] || 0,
          ganancia: ganDia[clave] || 0,
        })
      }
    }

    // Productos más vendidos y ventas por categoría
    const porProducto = {}
    const porCategoria = {}
    // Ganancias: solo cuentan los renglones con costo; lo demás se avisa aparte
    const ganProducto = {}
    const ganCategoria = {}
    const sinCosto = {}
    let costoVendido = 0
    let ventasConCosto = 0
    let ventasSinCosto = 0
    for (const v of delPeriodo) {
      for (const p of v.partidas) {
        const acum = (porProducto[p.productoId] ||= { nombre: p.nombre, unidad: p.unidad, cantidad: 0, importe: 0 })
        acum.cantidad += p.cantidad
        acum.importe += p.importe
        const cat = productos.find((x) => x.id === p.productoId)?.categoria || 'Sin categoría'
        porCategoria[cat] = (porCategoria[cat] || 0) + p.importe

        const g = gananciaDe(p)
        if (g === null) {
          ventasSinCosto += p.importe
          sinCosto[p.productoId || p.nombre] = p.nombre
          continue
        }
        costoVendido += p.importe - g
        ventasConCosto += p.importe
        const gp = (ganProducto[p.productoId || p.nombre] ||= { nombre: p.nombre, importe: 0, ganancia: 0 })
        gp.importe += p.importe
        gp.ganancia += g
        const gc = (ganCategoria[cat] ||= { nombre: cat, importe: 0, ganancia: 0 })
        gc.importe += p.importe
        gc.ganancia += g
      }
    }
    const conMargen = (x) => ({ ...x, margen: x.importe ? x.ganancia / x.importe : 0 })
    const ganancias = {
      total: ventasConCosto - costoVendido,
      costo: costoVendido,
      margen: ventasConCosto ? (ventasConCosto - costoVendido) / ventasConCosto : 0,
      ventasSinCosto,
      sinCosto: Object.values(sinCosto).sort((a, b) => a.localeCompare(b, 'es')),
      productos: Object.values(ganProducto).map(conMargen).sort((a, b) => b.ganancia - a.ganancia),
      categorias: Object.values(ganCategoria).map(conMargen).sort((a, b) => b.ganancia - a.ganancia),
    }
    const top = Object.values(porProducto).sort((a, b) => b.importe - a.importe).slice(0, 10)
    const categorias = Object.entries(porCategoria)
      .map(([nombre, importe]) => ({ nombre, importe }))
      .sort((a, b) => b.importe - a.importe)

    return { lista, delPeriodo, total, articulos, serie, top, categorias, ganancias }
  }, [ventas, productos, periodo]) // eslint-disable-line react-hooks/exhaustive-deps

  const porSurtir = productos
    .filter((p) => Number(p.existencia) <= 0 || (Number(p.minimo) > 0 && Number(p.existencia) <= Number(p.minimo)))
    .sort((a, b) => Number(a.existencia) - Number(b.existencia))

  const numVentas = datos.delPeriodo.length
  const hayDemo = productos.some((p) => p.demo)
  const modoPruebas = new URLSearchParams(window.location.search).has('pruebas')
  const ventasFiado = datos.delPeriodo.filter((v) => v.metodoPago === 'fiado').reduce((s, v) => s + v.total, 0)
  const totalAbonos = abonos.reduce((s, a) => s + a.monto, 0)
  const efectivoEsperado = datos.total - ventasFiado + totalAbonos
  const promedio = numVentas ? datos.total / numVentas : 0
  const gan = datos.ganancias
  const hayCostos = gan.costo > 0 || gan.productos.length > 0

  async function alCargarDemo() {
    setMensaje('Cargando datos de prueba…')
    try {
      setMensaje(await cargarDatosDemo())
    } catch (e) {
      setMensaje(`Error: ${e.message}`)
    }
    await recargar()
  }

  async function alBorrarDemo() {
    if (!window.confirm('¿Borrar todos los productos y ventas de prueba? Tus datos reales no se tocan.')) return
    try {
      setMensaje(await borrarDatosDemo())
    } catch (e) {
      setMensaje(`Error: ${e.message}`)
    }
    await recargar()
  }

  return (
    <section>
      <div className="encabezado">
        <div>
          <h1>Reportes</h1>
          <p className="sub">
            {inicio.toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}
            {!unDia && ` – ${new Date(fin - 1).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}`}
            {cargando && ' · Cargando…'}
          </p>
        </div>
        <div className="periodos">
          {PERIODOS.map((p) => (
            <button key={p.id} className={periodo === p.id ? 'activo' : ''} onClick={() => setPeriodo(p.id)}>
              {p.nombre}
            </button>
          ))}
        </div>
      </div>

      {/* Indicadores principales */}
      <div className="kpis">
        <div className="kpi destacado">
          <span>Ventas totales</span>
          <strong>{dinero.format(datos.total)}</strong>
          <small>
            Efectivo esperado en caja: {dinero.format(efectivoEsperado)}
            {(ventasFiado > 0 || totalAbonos > 0) &&
              ` (fiado ${dinero.format(ventasFiado)}, abonos ${dinero.format(totalAbonos)})`}
          </small>
        </div>
        <div className="kpi">
          <span>Ganancia</span>
          <strong className={gan.total < 0 ? 'negativo' : ''}>{hayCostos ? dinero.format(gan.total) : '—'}</strong>
          <small>{hayCostos ? `Margen ${porcentaje(gan.margen)}` : 'Falta el costo de tus productos'}</small>
        </div>
        <div className="kpi">
          <span>Número de ventas</span>
          <strong>{numVentas}</strong>
          <small>{datos.articulos.toLocaleString('es-MX')} artículos</small>
        </div>
        <div className="kpi">
          <span>Ticket promedio</span>
          <strong>{dinero.format(promedio)}</strong>
        </div>
      </div>

      <div className="tarjeta">
        <div className="encabezado-grafica">
          <h3>
            {grafica === 'ganancia' ? 'Ganancia' : 'Ventas'} {unDia ? 'por hora' : 'por día'}
          </h3>
          <div className="periodos chica">
            <button className={grafica === 'ventas' ? 'activo' : ''} onClick={() => setGrafica('ventas')}>
              Ventas
            </button>
            <button className={grafica === 'ganancia' ? 'activo' : ''} onClick={() => setGrafica('ganancia')}>
              Ganancia
            </button>
          </div>
        </div>
        <Barras
          serie={grafica === 'ganancia' ? datos.serie.map((d) => ({ ...d, valor: Math.max(d.ganancia, 0) })) : datos.serie}
          mostrarCada={datos.serie.length > 15 ? 5 : 1}
        />
      </div>

      <Ganancias gan={gan} hayCostos={hayCostos} hayVentas={numVentas > 0} />

      <div className="dos-columnas">
        <div className="tarjeta">
          <h3>Productos más vendidos</h3>
          {datos.top.length === 0 ? (
            <p className="sub">Sin ventas en este periodo.</p>
          ) : (
            <BarrasHorizontales
              filas={datos.top.map((p) => ({
                nombre: p.nombre,
                valor: p.importe,
                detalle: p.unidad === 'kg' ? formatoKg(p.cantidad) : `${p.cantidad} pz`,
              }))}
            />
          )}
        </div>
        <div className="tarjeta">
          <h3>Ventas por categoría</h3>
          {datos.categorias.length === 0 ? (
            <p className="sub">Sin ventas en este periodo.</p>
          ) : (
            <BarrasHorizontales
              filas={datos.categorias.map((c) => ({
                nombre: c.nombre,
                valor: c.importe,
                detalle: `${Math.round((c.importe / datos.total) * 100)}%`,
              }))}
            />
          )}
        </div>
      </div>

      <div className="dos-columnas">
        <div className="tarjeta">
          <h3>Por surtir ({porSurtir.length})</h3>
          {porSurtir.length === 0 ? (
            <p className="sub">Todo el inventario está por encima del mínimo.</p>
          ) : (
            <table className="tabla compacta">
              <thead>
                <tr><th>Producto</th><th className="num">Existencia</th><th className="num">Mínimo</th></tr>
              </thead>
              <tbody>
                {porSurtir.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {p.nombre}
                      <span className={`estado ${Number(p.existencia) <= 0 ? 'agotado' : 'bajo'}`}>
                        {Number(p.existencia) <= 0 ? 'Agotado' : 'Bajo'}
                      </span>
                    </td>
                    <td className="num">{p.unidad === 'kg' ? formatoKg(p.existencia) : `${p.existencia} pz`}</td>
                    <td className="num">{p.unidad === 'kg' ? formatoKg(p.minimo) : `${p.minimo} pz`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="tarjeta">
          <h3>Ventas del periodo</h3>
          {datos.lista.length === 0 ? (
            <p className="sub">Sin ventas en este periodo.</p>
          ) : (
            <>
              <table className="tabla compacta">
                <thead>
                  <tr><th>Folio</th><th>Fecha</th><th className="num">Total</th></tr>
                </thead>
                <tbody>
                  {datos.lista.slice(0, 30).map((v) => (
                    <FilaVenta
                      key={v.id}
                      venta={v}
                      cajero={cajeros[v.usuarioId]}
                      abierta={abierta === v.id}
                      alternar={() => setAbierta(abierta === v.id ? null : v.id)}
                      alDevolver={soloConsulta ? null : () => setDevolviendo(v)}
                    />
                  ))}
                </tbody>
              </table>
              {datos.lista.length > 30 && <p className="sub">Mostrando las 30 más recientes de {datos.lista.length}.</p>}
            </>
          )}
        </div>
      </div>

      {devolviendo && (
        <DevolverVenta
          venta={devolviendo}
          alTerminar={() => recargar()}
          alCerrar={() => setDevolviendo(null)}
        />
      )}

      {/* Datos de prueba: solo aparece si la tienda tiene datos de prueba (para borrarlos),
          o si se abre la app con ?pruebas en la dirección (para cargarlos al hacer demostraciones) */}
      {!soloConsulta && (hayDemo || modoPruebas) && (
        <div className="tarjeta pruebas">
          <h3>Datos de prueba</h3>
          <p className="sub">
            {hayDemo
              ? 'Tu tienda tiene productos y ventas de prueba. Bórralos para empezar con tus datos reales; tus productos y ventas reales no se tocan.'
              : 'Carga productos de prueba con 30 días de ventas simuladas, para hacer una demostración. Se borran con un clic sin tocar los datos reales.'}
          </p>
          <div className="botones izquierda">
            {modoPruebas && !hayDemo && <button className="primario" onClick={alCargarDemo}>Cargar datos de prueba</button>}
            {hayDemo && <button className="peligro" onClick={alBorrarDemo}>Borrar datos de prueba</button>}
          </div>
        </div>
      )}
      {mensaje && <p className={/^(Error|No se)/.test(mensaje) ? 'error' : 'ok-texto'}>{mensaje}</p>}
    </section>
  )
}

// Fila de venta que se expande para ver el detalle del ticket
function FilaVenta({ venta, cajero, abierta, alternar, alDevolver }) {
  const f = new Date(venta.fecha)
  return (
    <>
      <tr className={`clicable${venta.cancelada ? ' fila-anulada' : ''}`} onClick={alternar}>
        <td className="codigo">#{String(venta.folio).padStart(5, '0')}</td>
        <td>
          {f.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}{' '}
          {f.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
        </td>
        <td className="num">
          {venta.cancelada ? (
            <span className="estado anulado">Cancelada</span>
          ) : (
            <>
              {dinero.format(venta.total)}
              {venta.devuelto > 0 && <div className="unidad">devuelto {dinero.format(venta.devuelto)}</div>}
            </>
          )}
        </td>
      </tr>
      {abierta && (
        <tr className="detalle">
          <td colSpan={3}>
            {venta.partidasOriginales.map((p, i) => (
              <div key={i} className="linea-ticket">
                <span>
                  {p.unidad === 'kg' ? formatoKg(p.cantidad) : `${p.cantidad} ×`} {p.nombre}
                  {p.devuelto > 0 && (
                    <span className="devuelto-linea">
                      {' '}
                      · devuelto {p.unidad === 'kg' ? formatoKg(p.devuelto) : p.devuelto}
                    </span>
                  )}
                </span>
                <span>{dinero.format(p.importe)}</span>
              </div>
            ))}
            <div className="linea-ticket sub">
              {venta.metodoPago === 'fiado' ? (
                <span>Venta fiada</span>
              ) : (
                <>
                  <span>Pagó {dinero.format(venta.pago)}</span>
                  <span>Cambio {dinero.format(venta.cambio)}</span>
                </>
              )}
            </div>
            {cajero && <div className="linea-ticket sub">Atendió: {cajero}</div>}
            <div className="acciones-venta">
              <button
                className="reimprimir"
                onClick={(e) => {
                  e.stopPropagation()
                  imprimir(<TicketVenta venta={venta} reimpresion />)
                }}
              >
                Reimprimir ticket
              </button>
              {alDevolver && !venta.cancelada && (
                <button
                  className="reimprimir texto-peligro"
                  onClick={(e) => {
                    e.stopPropagation()
                    alDevolver()
                  }}
                >
                  Devolver o cancelar
                </button>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

// Gráfica de barras verticales con tooltip al pasar el mouse
function Barras({ serie, mostrarCada }) {
  const [activa, setActiva] = useState(null)
  const max = Math.max(...serie.map((d) => d.valor), 1)
  return (
    <div className="grafica">
      <div className="eje-y">
        <span>{dineroCorto.format(max)}</span>
        <span>{dineroCorto.format(0)}</span>
      </div>
      <div className="area-barras" onMouseLeave={() => setActiva(null)}>
        {serie.map((d, i) => (
          <div key={i} className="columna" onMouseEnter={() => setActiva(i)}>
            {activa === i && (
              <div className="tooltip">
                <div>{d.detalle}</div>
                <strong>{dinero.format(d.valor)}</strong>
              </div>
            )}
            <div className="pista">
              <div
                className={`barra ${activa === i ? 'resaltada' : ''}`}
                style={{ height: `${(d.valor / max) * 100}%` }}
              />
            </div>
            <span className="etiqueta-x">{i % mostrarCada === 0 ? d.etiqueta : ''}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// Lista con barras horizontales (ranking)
function BarrasHorizontales({ filas }) {
  const max = Math.max(...filas.map((f) => f.valor), 1)
  return (
    <div className="ranking">
      {filas.map((f, i) => (
        <div key={i} className="fila-ranking" title={`${f.nombre}: ${dinero.format(f.monto ?? f.valor)} (${f.detalle})`}>
          <div className="nombre-ranking">
            <span>{f.nombre}</span>
            <span className="unidad">{f.detalle}</span>
          </div>
          <div className="linea-ranking">
            <div className="pista-h">
              <div className="barra-h" style={{ width: `${(f.valor / max) * 100}%` }} />
            </div>
            <strong className={f.monto < 0 ? 'negativo' : ''}>{dinero.format(f.monto ?? f.valor)}</strong>
          </div>
        </div>
      ))}
    </div>
  )
}

// Ganancias del periodo: por producto y por categoría, y aviso de productos sin costo
function Ganancias({ gan, hayCostos, hayVentas }) {
  if (!hayVentas) return null
  if (!hayCostos) {
    return (
      <div className="tarjeta ganancias-vacio">
        <h3>Ganancias</h3>
        <p className="sub">
          Para saber cuánto ganas, registra lo que te cuesta cada producto: en <strong>Productos</strong> (campo Costo), al
          registrar una <strong>Entrada</strong> de mercancía o con la plantilla de Excel. Desde ese momento, cada venta guarda
          su ganancia.
        </p>
      </div>
    )
  }
  const filas = (lista) =>
    lista.slice(0, 8).map((x) => ({
      nombre: x.nombre,
      valor: Math.max(x.ganancia, 0),
      monto: x.ganancia,
      detalle: `margen ${porcentaje(x.margen)}`,
    }))
  return (
    <>
      {gan.ventasSinCosto > 0 && (
        <div className="aviso-sin-costo">
          <p>
            {dinero.format(gan.ventasSinCosto)} de ventas no entran en la ganancia porque{' '}
            {gan.sinCosto.length === 1 ? 'un producto no tiene' : `${gan.sinCosto.length} productos no tienen`} costo
            registrado. Pónselo en Productos para que cuenten.
          </p>
          <details>
            <summary>Ver cuáles</summary>
            <p>{gan.sinCosto.join(', ')}</p>
          </details>
        </div>
      )}
      <div className="dos-columnas">
        <div className="tarjeta">
          <h3>Lo que más ganancia te deja</h3>
          <BarrasHorizontales filas={filas(gan.productos)} />
        </div>
        <div className="tarjeta">
          <h3>Ganancia por categoría</h3>
          <BarrasHorizontales filas={filas(gan.categorias)} />
          <p className="nota-costo sub">
            Vendiste {dinero.format(gan.costo + gan.total)} con costo registrado: {dinero.format(gan.costo)} fue lo que te
            costó la mercancía y {dinero.format(gan.total)} es tu ganancia.
          </p>
        </div>
      </div>
    </>
  )
}
