// Formatos impresos: ticket de venta, comprobante de corte y estado de cuenta de fiado.
// Todo en negro (las impresoras térmicas no imprimen grises) y en una sola columna angosta.
import { datosTienda } from '../data/sesion.js'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
// Formato corto para que quepa en 58 mm: 07/12/26 14:05
const fechaHora = (f) => {
  const d = new Date(f)
  const dos = (n) => String(n).padStart(2, '0')
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)} ${dos(d.getHours())}:${dos(d.getMinutes())}`
}
const fecha = (f) => new Date(f).toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: '2-digit' })
const formatoKg = (n) => `${Number(n).toLocaleString('es-MX', { maximumFractionDigits: 3 })} kg`
const folio = (n) => String(n).padStart(5, '0')

function Encabezado({ titulo, subtitulo, tienda }) {
  const t = tienda || datosTienda()
  return (
    <div className="tk-centro">
      <div className="tk-tienda">{t.nombre.toUpperCase()}</div>
      {t.direccion && <div>{t.direccion}</div>}
      {t.telefono && <div>Tel. {t.telefono}</div>}
      {titulo && <div className="tk-titulo">{titulo}</div>}
      {subtitulo && <div>{subtitulo}</div>}
    </div>
  )
}

function Linea({ izq, der, fuerte }) {
  return (
    <div className={`tk-linea${fuerte ? ' tk-fuerte' : ''}`}>
      <span>{izq}</span>
      <span>{der}</span>
    </div>
  )
}

function Pie({ mensaje = true, tienda }) {
  const t = tienda || datosTienda()
  return (
    <>
      {mensaje && t.mensaje && <div className="tk-centro tk-mensaje">{t.mensaje}</div>}
      <div className="tk-centro tk-firma">Orbe Tienda · orbetienda.com</div>
    </>
  )
}

const Corte = () => <div className="tk-corte" />

// Ticket de una venta
// `tienda` (opcional) sirve para la vista previa de Mi tienda antes de guardar
export function TicketVenta({ venta, clienteNombre, saldoNuevo, reimpresion = false, tienda }) {
  const articulos = venta.partidas.reduce((s, p) => s + (p.unidad === 'kg' ? 1 : p.cantidad), 0)
  return (
    <div className="tk">
      <Encabezado tienda={tienda} />
      <Corte />
      <Linea izq={`Folio ${folio(venta.folio)}`} der={fechaHora(venta.fecha)} />
      {reimpresion && <div className="tk-centro tk-fuerte">*** REIMPRESIÓN ***</div>}
      <Corte />
      {venta.partidas.map((p, i) => (
        <div key={i} className="tk-partida">
          <div>{p.nombre}</div>
          <Linea
            izq={`${p.unidad === 'kg' ? formatoKg(p.cantidad) : `${p.cantidad} pz`} x ${dinero.format(p.precio)}`}
            der={dinero.format(p.importe)}
          />
        </div>
      ))}
      <Corte />
      <Linea izq="TOTAL" der={dinero.format(venta.total)} fuerte />
      {venta.metodoPago === 'fiado' ? (
        <>
          <Linea izq="Forma de pago" der="Fiado" />
          {clienteNombre && <Linea izq="Cliente" der={clienteNombre} />}
          {saldoNuevo !== undefined && <Linea izq="Saldo pendiente" der={dinero.format(saldoNuevo)} />}
        </>
      ) : (
        <>
          <Linea izq="Efectivo" der={dinero.format(venta.pago)} />
          <Linea izq="Cambio" der={dinero.format(venta.cambio)} />
        </>
      )}
      <Linea izq="Artículos" der={articulos} />
      <Corte />
      <Pie tienda={tienda} />
    </div>
  )
}

// Nombre legible de cada billete o moneda guardado en el conteo del corte (b500, m10, m050…)
function denominacion(clave) {
  const valor = clave === 'm050' ? 0.5 : Number(clave.slice(1))
  const nombre = valor < 1 ? '50¢' : `$${valor.toLocaleString('es-MX')}`
  return { valor, texto: `${clave.startsWith('m') ? 'Mon.' : 'Bil.'} ${nombre}` }
}

function resultado(d) {
  if (Math.abs(d) < 0.005) return 'CUADRA'
  return d > 0 ? `SOBRAN ${dinero.format(d)}` : `FALTAN ${dinero.format(-d)}`
}

// Comprobante de corte de caja
export function TicketCorte({ corte }) {
  const conteo = Object.entries(corte.conteo || {})
    .map(([clave, cant]) => ({ ...denominacion(clave), cant: Number(cant) }))
    .filter((x) => x.cant > 0)
    .sort((a, b) => b.valor - a.valor)
  return (
    <div className="tk">
      <Encabezado titulo={`CORTE DE CAJA #${corte.folio}`} />
      <Corte />
      <Linea izq="Desde" der={fechaHora(corte.desde)} />
      <Linea izq="Hasta" der={fechaHora(corte.hasta)} />
      <Linea izq="Ventas" der={corte.numVentas} />
      <Corte />
      <Linea izq="Fondo inicial" der={dinero.format(corte.fondoInicial)} />
      <Linea izq="+ Ventas efectivo" der={dinero.format(corte.ventasEfectivo)} />
      <Linea izq="+ Abonos fiado" der={dinero.format(corte.abonos)} />
      <Linea izq="+ Entradas" der={dinero.format(corte.entradas)} />
      <Linea izq="- Salidas" der={dinero.format(corte.salidas)} />
      {corte.devoluciones > 0 && <Linea izq="- Devoluciones" der={dinero.format(corte.devoluciones)} />}
      <Linea izq="DEBE HABER" der={dinero.format(corte.esperado)} fuerte />
      <Linea izq="SE CONTÓ" der={dinero.format(corte.contado)} fuerte />
      <div className="tk-centro tk-fuerte tk-resultado">{resultado(corte.diferencia)}</div>
      <Corte />
      <Linea izq="Fondo que se queda" der={dinero.format(corte.fondoSiguiente)} />
      <Linea izq="Se retira" der={dinero.format(corte.retiro)} fuerte />
      {corte.ventasFiado > 0 && <Linea izq="Ventas fiadas" der={dinero.format(corte.ventasFiado)} />}
      {conteo.length > 0 && (
        <>
          <Corte />
          {conteo.map((x) => (
            <Linea key={x.texto} izq={`${x.cant} x ${x.texto}`} der={dinero.format(x.cant * x.valor)} />
          ))}
        </>
      )}
      {corte.notas && (
        <>
          <Corte />
          <div>Notas: {corte.notas}</div>
        </>
      )}
      <Corte />
      <div className="tk-firma-linea">Firma</div>
      <Pie mensaje={false} />
    </div>
  )
}

// Estado de cuenta de un cliente de fiado
export function EstadoCuenta({ cliente, movimientos }) {
  const lista = movimientos.slice(0, 30) // los 30 más recientes, para no gastar tanto rollo
  return (
    <div className="tk">
      <Encabezado titulo="ESTADO DE CUENTA" subtitulo={fechaHora(new Date())} />
      <Corte />
      <Linea izq="Cliente" der={cliente.nombre} />
      {cliente.telefono && <Linea izq="Teléfono" der={cliente.telefono} />}
      {cliente.limite ? <Linea izq="Límite" der={dinero.format(cliente.limite)} /> : null}
      <Corte />
      {lista.map((m) => (
        <Linea
          key={m.id}
          izq={`${fecha(m.fecha)} ${m.tipo === 'cargo' ? 'Compra' : m.tipo === 'devolucion' ? 'Devolución' : 'Abono'}`}
          der={`${m.tipo === 'cargo' ? '+' : '-'}${dinero.format(m.monto)}`}
        />
      ))}
      {movimientos.length > lista.length && <div className="tk-centro">(solo los últimos {lista.length})</div>}
      <Corte />
      <Linea izq="SALDO A PAGAR" der={dinero.format(cliente.saldo)} fuerte />
      <Corte />
      <Pie mensaje={false} />
    </div>
  )
}

// Comprobante de devolución o cancelación (para el cliente o para el archivo)
export function TicketDevolucion({ devolucion }) {
  const d = devolucion
  return (
    <div className="tk">
      <Encabezado titulo={d.completa ? 'VENTA CANCELADA' : 'DEVOLUCIÓN'} subtitulo={`#${folio(d.folio)} · Venta #${folio(d.ventaFolio)}`} />
      <div className="tk-centro">{fechaHora(d.fecha)}</div>
      <Corte />
      {d.partidas.map((p, i) => (
        <div key={i}>
          <div>{p.nombre}</div>
          <Linea
            izq={p.unidad === 'kg' ? formatoKg(p.cantidad) : `${Number(p.cantidad)} x ${dinero.format(p.precio)}`}
            der={dinero.format(p.importe)}
          />
        </div>
      ))}
      <Corte />
      <Linea izq="TOTAL DEVUELTO" der={dinero.format(d.total)} fuerte />
      {d.credito > 0 && <Linea izq="Descontado de su cuenta" der={dinero.format(d.credito)} />}
      {d.efectivo > 0 && <Linea izq="Entregado en efectivo" der={dinero.format(d.efectivo)} />}
      <div>Motivo: {d.motivo}</div>
      <Corte />
      <Pie mensaje={false} />
    </div>
  )
}
