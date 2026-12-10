import { useEffect, useMemo, useRef, useState } from 'react'
import { obtenerProductos, guardarProducto } from '../data/productos.js'
import { registrarVenta, obtenerVenta } from '../data/ventas.js'
import VentasRecientes from '../components/VentasRecientes.jsx'
import DevolverVenta from '../components/DevolverVenta.jsx'
import { nombreTienda, esDueno } from '../data/sesion.js'
import { imprimir } from '../components/Impresion.jsx'
import { TicketVenta } from '../components/Tickets.jsx'
import { obtenerClientes, guardarCliente } from '../data/fiado.js'
import { useConexion, esFallaDeRed } from '../lib/conexion.js'
import EscanerCamara, { BotonCamara } from '../components/EscanerCamara.jsx'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const redondear = (n) => Math.round(n * 100) / 100
const formatoKg = (n) =>
  `${Number(n).toLocaleString('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} kg`

const ATAJOS_KG = [
  { texto: '¼ kg', valor: 0.25 },
  { texto: '½ kg', valor: 0.5 },
  { texto: '1 kg', valor: 1 },
]
const ATAJOS_DINERO = [10, 20, 50, 100]
const BILLETES = [20, 50, 100, 200, 500, 1000]

// Partida de pieza con nueva cantidad e importe recalculado
function conCantidad(partida, cantidad) {
  return { ...partida, cantidad, importe: redondear(partida.precio * cantidad) }
}

// Calcula kilos e importe de un producto a granel según el modo
function calcularGranel(granel) {
  const valor = Number(granel.valor)
  const precio = granel.producto.precio
  if (!(valor > 0)) return { cantidad: 0, importe: 0 }
  if (granel.modo === 'kg') return { cantidad: valor, importe: redondear(valor * precio) }
  return { cantidad: Math.round((valor / precio) * 1000) / 1000, importe: redondear(valor) }
}

export default function Caja() {
  const [productos, setProductos] = useState([])
  const [carrito, setCarrito] = useState([])
  const [entrada, setEntrada] = useState('')
  const [seleccion, setSeleccion] = useState(0)
  const [aviso, setAviso] = useState('')
  const [granel, setGranel] = useState(null) // { producto, modo: 'kg'|'dinero', valor, indice }
  const [cobro, setCobro] = useState(null) // { metodo, pago, cliente, busqueda, nuevo }
  const [clientes, setClientes] = useState([])
  const [errorCobro, setErrorCobro] = useState('')
  const [ticket, setTicket] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const enLinea = useConexion()
  const [nuevo, setNuevo] = useState(null) // alta rápida: { codigo, nombre, precio, unidad }
  const [verDevoluciones, setVerDevoluciones] = useState(false)
  const [devolviendo, setDevolviendo] = useState(null) // venta recién cobrada que se va a cancelar
  const [errorNuevo, setErrorNuevo] = useState('')
  const [camara, setCamara] = useState(false)
  const entradaRef = useRef(null)

  useEffect(() => {
    obtenerProductos()
      .then(setProductos)
      .catch((e) => setAviso(`No se pudieron cargar los productos: ${e.message}`))
  }, [])

  const total = redondear(carrito.reduce((s, p) => s + p.importe, 0))
  const articulos = carrito.reduce((s, p) => s + (p.unidad === 'kg' ? 1 : p.cantidad), 0)

  // Sugerencias al escribir un nombre (útil para granel sin código de barras)
  const sugerencias = useMemo(() => {
    const q = entrada.trim().toLowerCase()
    if (q.length < 2 || /^\d+$/.test(q)) return []
    return productos.filter((p) => p.nombre.toLowerCase().includes(q)).slice(0, 8)
  }, [entrada, productos])

  // Cuánto de cada producto hay en el carrito (para avisar si no alcanza la existencia)
  const enCarrito = useMemo(() => {
    const m = {}
    for (const p of carrito) m[p.productoId] = (m[p.productoId] || 0) + p.cantidad
    return m
  }, [carrito])

  function enfocar() {
    setTimeout(() => entradaRef.current?.focus(), 0)
  }

  function agregar(producto, enfocarDespues = true) {
    setEntrada('')
    setAviso('')
    setSeleccion(0)
    if (producto.unidad === 'kg') {
      setGranel({ producto, modo: 'kg', valor: '', indice: null })
      return
    }
    setCarrito((c) => {
      const i = c.findIndex((p) => p.productoId === producto.id)
      if (i >= 0) return c.map((p, j) => (j === i ? conCantidad(p, p.cantidad + 1) : p))
      return [
        ...c,
        {
          productoId: producto.id,
          nombre: producto.nombre,
          unidad: 'pieza',
          precio: producto.precio,
          cantidad: 1,
          importe: redondear(producto.precio),
        },
      ]
    })
    if (enfocarDespues) enfocar()
  }

  // Código leído con la cámara del celular
  function porCamara(codigo) {
    const producto = productos.find((p) => p.codigo === codigo)
    if (producto) {
      if (producto.unidad === 'kg') {
        // Granel: se cierra la cámara para capturar los kilos o el dinero
        setCamara(false)
        agregar(producto)
        return null
      }
      agregar(producto, false)
      return { texto: `${producto.nombre} · ${dinero.format(producto.precio)}`, tipo: 'ok' }
    }
    if (esDueno()) {
      setCamara(false)
      setErrorNuevo('')
      setNuevo({ codigo, nombre: '', precio: '', unidad: 'pieza' })
      return null
    }
    return { texto: `El código ${codigo} no está dado de alta. Pídele al dueño que lo registre.`, tipo: 'error' }
  }

  function alPresionarTecla(e) {
    if (e.key === 'ArrowDown' && sugerencias.length) {
      e.preventDefault()
      setSeleccion((s) => Math.min(s + 1, sugerencias.length - 1))
    } else if (e.key === 'ArrowUp' && sugerencias.length) {
      e.preventDefault()
      setSeleccion((s) => Math.max(s - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const texto = entrada.trim()
      if (!texto) return
      const porCodigo = productos.find((p) => p.codigo === texto)
      if (porCodigo) return agregar(porCodigo)
      if (sugerencias.length) return agregar(sugerencias[seleccion] || sugerencias[0])
      if (/^\d{4,}$/.test(texto)) {
        setEntrada('')
        if (esDueno()) {
          // Código que no existe: darlo de alta aquí mismo y seguir con la venta
          setErrorNuevo('')
          setNuevo({ codigo: texto, nombre: '', precio: '', unidad: 'pieza' })
        } else {
          setAviso(`El código ${texto} no está dado de alta. Pídele al dueño que registre el producto.`)
        }
        return
      }
      setAviso(`No se encontró ningún producto con "${texto}".`)
      setEntrada('')
    }
  }

  async function guardarNuevo(e) {
    e.preventDefault()
    const nombre = nuevo.nombre.trim()
    const precio = Number(nuevo.precio)
    if (!nombre) return setErrorNuevo('Escribe el nombre del producto.')
    if (!(precio > 0)) return setErrorNuevo('El precio debe ser mayor a 0.')
    setGuardando(true)
    setErrorNuevo('')
    try {
      const lista = await guardarProducto({
        codigo: nuevo.codigo,
        nombre,
        categoria: '',
        unidad: nuevo.unidad,
        precio,
        existencia: 0,
        minimo: 0,
      })
      setProductos(lista)
      setNuevo(null)
      const creado = lista.find((p) => p.codigo === nuevo.codigo)
      if (creado) agregar(creado)
      else enfocar()
    } catch (err) {
      setErrorNuevo(err.message)
    } finally {
      setGuardando(false)
    }
  }

  function cerrarNuevo() {
    setNuevo(null)
    enfocar()
  }

  function cambiarPiezas(indice, delta) {
    setCarrito((c) =>
      c.map((p, j) => (j === indice ? conCantidad(p, Math.max(1, p.cantidad + delta)) : p)),
    )
  }

  function quitar(indice) {
    setCarrito((c) => c.filter((_, j) => j !== indice))
    enfocar()
  }

  function editarGranel(indice) {
    const partida = carrito[indice]
    const producto = productos.find((p) => p.id === partida.productoId) || {
      id: partida.productoId,
      nombre: partida.nombre,
      precio: partida.precio,
    }
    setGranel({ producto, modo: 'kg', valor: String(partida.cantidad), indice })
  }

  function confirmarGranel(e) {
    e.preventDefault()
    const { cantidad, importe } = calcularGranel(granel)
    if (!(cantidad > 0)) return
    const { producto, indice } = granel
    const partida = {
      productoId: producto.id,
      nombre: producto.nombre,
      unidad: 'kg',
      precio: producto.precio,
      cantidad,
      importe,
    }
    setCarrito((c) => (indice === null ? [...c, partida] : c.map((p, j) => (j === indice ? partida : p))))
    setGranel(null)
    enfocar()
  }

  function cerrarGranel() {
    setGranel(null)
    enfocar()
  }

  function abrirCobro() {
    if (!carrito.length || granel || ticket || !enLinea) return
    setErrorCobro('')
    setCobro({ metodo: 'efectivo', pago: '', cliente: null, busqueda: '', nuevo: null })
    obtenerClientes()
      .then(setClientes)
      .catch(() => setClientes([]))
  }

  async function guardarNuevoCliente() {
    const nombre = cobro.nuevo.nombre.trim()
    if (!nombre) return setErrorCobro('Escribe el nombre del cliente.')
    setErrorCobro('')
    try {
      const creado = await guardarCliente({ nombre, telefono: cobro.nuevo.telefono })
      setClientes((l) => [...l, creado])
      setCobro((c) => ({ ...c, cliente: creado, nuevo: null, busqueda: '' }))
    } catch (err) {
      setErrorCobro(`No se pudo guardar el cliente: ${err.message}`)
    }
  }

  function cerrarCobro() {
    setCobro(null)
    enfocar()
  }

  async function confirmarCobro(e) {
    e.preventDefault()
    if (guardando) return
    const esFiado = cobro.metodo === 'fiado'
    const pago = Number(cobro.pago)
    if (esFiado ? !cobro.cliente : !(pago >= total)) return
    if (esFiado && excedeLimite) {
      const ok = window.confirm(
        `${cobro.cliente.nombre} rebasará su límite de crédito de ${dinero.format(cobro.cliente.limite)}. ¿Anotar la venta de todos modos?`,
      )
      if (!ok) return
    }
    setGuardando(true)
    try {
      const venta = await registrarVenta({
        partidas: carrito,
        pago,
        metodo: cobro.metodo,
        clienteId: cobro.cliente?.id,
      })
      setCobro(null)
      setTicket(
        esFiado
          ? { ...venta, clienteNombre: cobro.cliente.nombre, saldoNuevo: redondear(cobro.cliente.saldo + total) }
          : venta,
      )
      setProductos(await obtenerProductos())
    } catch (err) {
      if (esFallaDeRed(err)) {
        setErrorCobro(
          'Se fue el internet y la venta no se pudo confirmar. El carrito sigue aquí. Cuando regrese la conexión, revisa en "Cancelar o devolver una venta" que no aparezca ya y vuelve a confirmar.',
        )
      } else {
        window.alert(`No se pudo registrar la venta: ${err.message}`)
      }
    } finally {
      setGuardando(false)
    }
  }

  function nuevaVenta() {
    setTicket(null)
    setCarrito([])
    enfocar()
  }

  function cancelarVenta() {
    if (!carrito.length) return
    if (!window.confirm('¿Cancelar la venta actual? Se vaciarán los productos.')) return
    setCarrito([])
    enfocar()
  }

  // Atajo de teclado: F2 para cobrar
  useEffect(() => {
    function alTeclear(e) {
      if (e.key === 'F2') {
        e.preventDefault()
        abrirCobro()
      }
    }
    window.addEventListener('keydown', alTeclear)
    return () => window.removeEventListener('keydown', alTeclear)
  })

  const calculoGranel = granel ? calcularGranel(granel) : null
  const pagoNum = cobro ? Number(cobro.pago) : 0
  const alcanza = cobro ? pagoNum >= total : false
  const esFiadoCobro = cobro?.metodo === 'fiado'
  const excedeLimite =
    esFiadoCobro && cobro.cliente && cobro.cliente.limite > 0 && cobro.cliente.saldo + total > cobro.cliente.limite
  const puedeConfirmar = cobro ? (esFiadoCobro ? !!cobro.cliente : alcanza) : false
  const clientesFiltrados = cobro
    ? clientes
        .filter((c) => c.nombre.toLowerCase().includes(cobro.busqueda.trim().toLowerCase()))
        .slice(0, 6)
    : []

  return (
    <section className="caja">
      <div className="caja-izq">
        <div className="entrada-caja">
          <div className="buscador-con-camara">
            <input
              ref={entradaRef}
              className="buscador"
              autoFocus
              placeholder="Escanea el código o escribe el nombre del producto…"
              value={entrada}
              onChange={(e) => {
                setEntrada(e.target.value)
                setSeleccion(0)
                setAviso('')
              }}
              onKeyDown={alPresionarTecla}
            />
            <BotonCamara onClick={() => setCamara(true)} />
          </div>
          {sugerencias.length > 0 && (
            <ul className="sugerencias">
              {sugerencias.map((p, i) => (
                <li
                  key={p.id}
                  className={i === seleccion ? 'activa' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    agregar(p)
                  }}
                >
                  <span>
                    {p.nombre}
                    {p.unidad === 'kg' && <span className="etiqueta">granel</span>}
                  </span>
                  <span className="unidad">
                    {dinero.format(p.precio)}
                    {p.unidad === 'kg' ? ' /kg' : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {aviso && <p className="error">{aviso}</p>}

        {carrito.length === 0 ? (
          <div className="vacio">
            Escanea un producto para empezar la venta.
            <button type="button" className="enlace" onClick={() => setVerDevoluciones(true)}>
              ¿Cobraste mal o te regresaron algo? Cancelar o devolver una venta
            </button>
          </div>
        ) : (
          <table className="tabla tarjetas">
            <thead>
              <tr>
                <th>Producto</th>
                <th className="num">Precio</th>
                <th className="centro">Cantidad</th>
                <th className="num">Importe</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {carrito.map((p, i) => {
                const prod = productos.find((x) => x.id === p.productoId)
                const noAlcanza = prod && enCarrito[p.productoId] > Number(prod.existencia)
                return (
                  <tr key={i}>
                    <td className="celda-titulo">
                      {p.nombre}
                      {noAlcanza && (
                        <div className="advertencia">
                          Existencia registrada: {p.unidad === 'kg' ? formatoKg(prod.existencia) : `${prod.existencia} pz`}
                        </div>
                      )}
                    </td>
                    <td className="num" data-label="Precio">
                      {dinero.format(p.precio)}
                      <span className="unidad">{p.unidad === 'kg' ? ' /kg' : ''}</span>
                    </td>
                    <td className="centro" data-label="Cantidad">
                      {p.unidad === 'kg' ? (
                        <button className="enlace" onClick={() => editarGranel(i)} title="Cambiar cantidad">
                          {formatoKg(p.cantidad)}
                        </button>
                      ) : (
                        <span className="contador">
                          <button onClick={() => cambiarPiezas(i, -1)}>−</button>
                          <strong>{p.cantidad}</strong>
                          <button onClick={() => cambiarPiezas(i, 1)}>+</button>
                        </span>
                      )}
                    </td>
                    <td className="num" data-label="Importe">
                      <strong>{dinero.format(p.importe)}</strong>
                    </td>
                    <td className="acciones esquina">
                      <button className="peligro" onClick={() => quitar(i)} title="Quitar">
                        ✕
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <aside className="caja-der barra-cobro">
        <span className="orbitas" aria-hidden="true" />
        <div className="total-etiqueta">Total</div>
        <div className="total">{dinero.format(total)}</div>
        <div className="sub">
          {articulos} {articulos === 1 ? 'artículo' : 'artículos'}
        </div>
        <button className="dorado grande" disabled={!carrito.length || !enLinea} onClick={abrirCobro}>
          {enLinea ? (
            <>
              Cobrar <small className="solo-escritorio">(F2)</small>
            </>
          ) : (
            'Sin internet'
          )}
        </button>
        <button disabled={!carrito.length} onClick={cancelarVenta}>
          Cancelar venta
        </button>
      </aside>

      {verDevoluciones && (
        <VentasRecientes
          alCambiar={() => obtenerProductos().then(setProductos)}
          alCerrar={() => {
            setVerDevoluciones(false)
            enfocar()
          }}
        />
      )}

      {devolviendo && (
        <DevolverVenta
          venta={devolviendo}
          clienteNombre={ticket?.clienteNombre}
          alTerminar={() => obtenerProductos().then(setProductos)}
          alCerrar={() => {
            setDevolviendo(null)
            nuevaVenta()
          }}
        />
      )}

      {/* Alta rápida: código que no existe (solo el dueño) */}
      {nuevo && (
        <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && cerrarNuevo()}>
          <form className="ventana angosta" onSubmit={guardarNuevo}>
            <h2>Producto nuevo</h2>
            <p className="sub">
              El código <strong>{nuevo.codigo}</strong> no está registrado. Dalo de alta y se agrega a la venta.
            </p>
            <label>
              Nombre *
              <input
                autoFocus
                value={nuevo.nombre}
                onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })}
                placeholder="Ej. Galletas Marías 170 g"
              />
            </label>
            <div className="pestanas">
              <button type="button" className={nuevo.unidad === 'pieza' ? 'activo' : ''} onClick={() => setNuevo({ ...nuevo, unidad: 'pieza' })}>
                Por pieza
              </button>
              <button type="button" className={nuevo.unidad === 'kg' ? 'activo' : ''} onClick={() => setNuevo({ ...nuevo, unidad: 'kg' })}>
                Por kilo
              </button>
            </div>
            <label>
              Precio {nuevo.unidad === 'kg' ? 'por kg' : 'por pieza'} *
              <input
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={nuevo.precio}
                onChange={(e) => setNuevo({ ...nuevo, precio: e.target.value })}
              />
            </label>
            <p className="sub">La existencia empieza en 0. Después puedes completar categoría y existencia en Productos.</p>
            {errorNuevo && <p className="error">{errorNuevo}</p>}
            <div className="botones">
              <button type="button" onClick={cerrarNuevo}>
                Cancelar
              </button>
              <button type="submit" className="primario" disabled={guardando}>
                {guardando ? 'Guardando…' : 'Guardar y agregar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Ventana de granel */}
      {granel && (
        <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && cerrarGranel()}>
          <form className="ventana angosta" onSubmit={confirmarGranel}>
            <h2>{granel.producto.nombre}</h2>
            <p className="sub">{dinero.format(granel.producto.precio)} por kg</p>

            <div className="pestanas">
              <button
                type="button"
                className={granel.modo === 'kg' ? 'activo' : ''}
                onClick={() => setGranel({ ...granel, modo: 'kg', valor: '' })}
              >
                Por kilos
              </button>
              <button
                type="button"
                className={granel.modo === 'dinero' ? 'activo' : ''}
                onClick={() => setGranel({ ...granel, modo: 'dinero', valor: '' })}
              >
                Por dinero ($)
              </button>
            </div>

            <label>
              {granel.modo === 'kg' ? 'Kilos' : 'Pesos'}
              <input
                autoFocus
                key={granel.modo}
                type="number"
                min="0"
                step={granel.modo === 'kg' ? '0.001' : '0.5'}
                value={granel.valor}
                onChange={(e) => setGranel({ ...granel, valor: e.target.value })}
                placeholder={granel.modo === 'kg' ? 'Ej. 0.750' : 'Ej. 20'}
              />
            </label>

            <div className="atajos">
              {granel.modo === 'kg'
                ? ATAJOS_KG.map((a) => (
                    <button type="button" key={a.texto} onClick={() => setGranel({ ...granel, valor: String(a.valor) })}>
                      {a.texto}
                    </button>
                  ))
                : ATAJOS_DINERO.map((m) => (
                    <button type="button" key={m} onClick={() => setGranel({ ...granel, valor: String(m) })}>
                      ${m}
                    </button>
                  ))}
            </div>

            <div className="resumen-granel">
              <span>{formatoKg(calculoGranel.cantidad)}</span>
              <strong>{dinero.format(calculoGranel.importe)}</strong>
            </div>

            <div className="botones">
              <button type="button" onClick={cerrarGranel}>
                Cancelar
              </button>
              <button type="submit" className="primario" disabled={!(calculoGranel.cantidad > 0)}>
                {granel.indice === null ? 'Agregar' : 'Actualizar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Ventana de cobro */}
      {cobro && (
        <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && cerrarCobro()}>
          <form className="ventana angosta" onSubmit={confirmarCobro}>
            <h2>Cobrar</h2>
            <div className="total centro">{dinero.format(total)}</div>

            <div className="pestanas">
              <button
                type="button"
                className={cobro.metodo === 'efectivo' ? 'activo' : ''}
                onClick={() => setCobro((c) => ({ ...c, metodo: 'efectivo' }))}
              >
                Efectivo
              </button>
              <button
                type="button"
                className={cobro.metodo === 'fiado' ? 'activo' : ''}
                onClick={() => setCobro((c) => ({ ...c, metodo: 'fiado' }))}
              >
                Fiado
              </button>
            </div>

            {cobro.metodo === 'efectivo' ? (
              <>
                <label>
                  Paga con
                  <input
                    autoFocus
                    type="number"
                    min="0"
                    step="0.5"
                    value={cobro.pago}
                    onChange={(e) => setCobro((c) => ({ ...c, pago: e.target.value }))}
                  />
                </label>

                <div className="atajos">
                  <button type="button" onClick={() => setCobro((c) => ({ ...c, pago: String(total) }))}>
                    Exacto
                  </button>
                  {BILLETES.filter((b) => b >= total).slice(0, 4).map((b) => (
                    <button type="button" key={b} onClick={() => setCobro((c) => ({ ...c, pago: String(b) }))}>
                      ${b}
                    </button>
                  ))}
                </div>

                <div className={`cambio ${cobro.pago && !alcanza ? 'falta' : ''}`}>
                  {cobro.pago === ''
                    ? 'Escribe con cuánto paga el cliente'
                    : alcanza
                      ? <>Cambio: <strong>{dinero.format(redondear(pagoNum - total))}</strong></>
                      : <>Faltan: <strong>{dinero.format(redondear(total - pagoNum))}</strong></>}
                </div>
              </>
            ) : cobro.cliente ? (
              <div className="cliente-elegido">
                <div>
                  <strong>{cobro.cliente.nombre}</strong>
                  <div className="unidad">
                    Debe {dinero.format(cobro.cliente.saldo)} · con esta venta quedará en{' '}
                    {dinero.format(redondear(cobro.cliente.saldo + total))}
                  </div>
                </div>
                <button type="button" className="enlace" onClick={() => setCobro((c) => ({ ...c, cliente: null }))}>
                  Cambiar
                </button>
              </div>
            ) : cobro.nuevo ? (
              <div className="nuevo-cliente">
                <label>
                  Nombre del cliente
                  <input
                    autoFocus
                    value={cobro.nuevo.nombre}
                    onChange={(e) => setCobro((c) => ({ ...c, nuevo: { ...c.nuevo, nombre: e.target.value } }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        guardarNuevoCliente()
                      }
                    }}
                    placeholder="Ej. Doña Rosa"
                  />
                </label>
                <label>
                  Teléfono <small>(opcional, para recordatorios por WhatsApp)</small>
                  <input
                    type="tel"
                    value={cobro.nuevo.telefono}
                    onChange={(e) => setCobro((c) => ({ ...c, nuevo: { ...c.nuevo, telefono: e.target.value } }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        guardarNuevoCliente()
                      }
                    }}
                    placeholder="10 dígitos"
                  />
                </label>
                <div className="fila-botones">
                  <button type="button" onClick={() => setCobro((c) => ({ ...c, nuevo: null }))}>
                    Cancelar
                  </button>
                  <button type="button" className="primario" onClick={guardarNuevoCliente}>
                    Guardar cliente
                  </button>
                </div>
              </div>
            ) : (
              <>
                <label>
                  ¿A quién se le fía?
                  <input
                    autoFocus
                    value={cobro.busqueda}
                    placeholder="Busca por nombre"
                    onChange={(e) => setCobro((c) => ({ ...c, busqueda: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        if (clientesFiltrados.length === 1) setCobro((c) => ({ ...c, cliente: clientesFiltrados[0] }))
                      }
                    }}
                  />
                </label>
                <ul className="lista-clientes">
                  {clientesFiltrados.map((c) => (
                    <li key={c.id}>
                      <button type="button" onClick={() => setCobro((x) => ({ ...x, cliente: c }))}>
                        <span>{c.nombre}</span>
                        <span className="unidad">{c.saldo > 0 ? `Debe ${dinero.format(c.saldo)}` : 'Sin adeudo'}</span>
                      </button>
                    </li>
                  ))}
                  {clientesFiltrados.length === 0 && (
                    <li className="sub">
                      {clientes.length === 0 ? 'Aún no tienes clientes de fiado.' : 'No hay clientes con ese nombre.'}
                    </li>
                  )}
                </ul>
                <button
                  type="button"
                  onClick={() => setCobro((c) => ({ ...c, nuevo: { nombre: c.busqueda, telefono: '' } }))}
                >
                  + Nuevo cliente
                </button>
              </>
            )}

            {excedeLimite && (
              <p className="advertencia-limite">
                Con esta venta rebasa su límite de crédito de {dinero.format(cobro.cliente.limite)}.
              </p>
            )}
            {errorCobro && <p className="error">{errorCobro}</p>}
            {!enLinea && !errorCobro && (
              <p className="error">Sin internet: espera a que regrese la conexión para confirmar la venta.</p>
            )}

            <div className="botones">
              <button type="button" onClick={cerrarCobro}>
                Regresar
              </button>
              <button type="submit" className="primario" disabled={!puedeConfirmar || guardando || !enLinea}>
                {guardando ? 'Guardando…' : esFiadoCobro ? 'Anotar a su cuenta' : 'Confirmar venta'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Ticket */}
      {ticket && !devolviendo && (
        <div className="fondo">
          <div className="ventana ticket">
            <div className="centro">
              <strong>{nombreTienda().toUpperCase()}</strong>
              <div className="sub">Folio #{String(ticket.folio).padStart(5, '0')}</div>
              <div className="sub">{new Date(ticket.fecha).toLocaleString('es-MX')}</div>
            </div>
            <hr />
            {ticket.partidas.map((p, i) => (
              <div key={i} className="linea-ticket">
                <div>
                  {p.nombre}
                  <div className="unidad">
                    {p.unidad === 'kg' ? formatoKg(p.cantidad) : `${p.cantidad} pz`} × {dinero.format(p.precio)}
                  </div>
                </div>
                <div>{dinero.format(p.importe)}</div>
              </div>
            ))}
            <hr />
            <div className="linea-ticket"><strong>TOTAL</strong><strong>{dinero.format(ticket.total)}</strong></div>
            {ticket.metodoPago === 'fiado' ? (
              <>
                <div className="linea-ticket"><span>Fiado a</span><span>{ticket.clienteNombre}</span></div>
                <div className="linea-ticket"><span>Saldo pendiente</span><span>{dinero.format(ticket.saldoNuevo)}</span></div>
              </>
            ) : (
              <>
                <div className="linea-ticket"><span>Efectivo</span><span>{dinero.format(ticket.pago)}</span></div>
                <div className="linea-ticket"><span>Cambio</span><span>{dinero.format(ticket.cambio)}</span></div>
              </>
            )}
            <hr />
            <div className="centro sub">¡Gracias por su compra!</div>
            <div className="firma-ticket">Orbe Tienda</div>
            <div className="botones-ticket">
              <button
                onClick={() =>
                  imprimir(<TicketVenta venta={ticket} clienteNombre={ticket.clienteNombre} saldoNuevo={ticket.saldoNuevo} />)
                }
              >
                Imprimir ticket
              </button>
              <button className="primario grande" autoFocus onClick={nuevaVenta}>
                Nueva venta
              </button>
            </div>
            <button
              type="button"
              className="enlace centro"
              onClick={async () => {
                try {
                  setDevolviendo(await obtenerVenta(ticket.id))
                } catch (e) {
                  window.alert(`No se pudo abrir la venta: ${e.message}`)
                }
              }}
            >
              ¿Se cobró mal? Cancelar esta venta
            </button>
          </div>
        </div>
      )}
      {camara && (
        <EscanerCamara
          titulo="Cobrar con la cámara"
          ayuda="Apunta al código de barras. Cada producto que leas se suma a la venta."
          onDetectar={porCamara}
          onCerrar={() => setCamara(false)}
        >
          <span>{articulos === 1 ? '1 artículo' : `${articulos} artículos`}</span>
          <strong>{dinero.format(total)}</strong>
        </EscanerCamara>
      )}
    </section>
  )
}
