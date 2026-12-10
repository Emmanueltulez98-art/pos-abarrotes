import { useEffect, useMemo, useRef, useState } from 'react'
import { obtenerProductos, guardarProducto, eliminarProducto } from '../data/productos.js'
import ImportarProductos from './ImportarProductos.jsx'
import EscanerCamara, { BotonCamara } from '../components/EscanerCamara.jsx'

// Formulario vacío para un producto nuevo
const VACIO = {
  codigo: '',
  nombre: '',
  categoria: '',
  unidad: 'pieza', // 'pieza' o 'kg' (granel)
  precio: '',
  costo: '',
  existencia: '',
  minimo: '',
}

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })

function formatoCantidad(valor, unidad) {
  const n = Number(valor) || 0
  if (unidad === 'kg') {
    return `${n.toLocaleString('es-MX', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} kg`
  }
  return `${n.toLocaleString('es-MX')} pz`
}

// Estado del inventario de un producto
function estado(p) {
  const existencia = Number(p.existencia) || 0
  const minimo = Number(p.minimo) || 0
  if (existencia <= 0) return { texto: 'Agotado', clase: 'agotado' }
  if (minimo > 0 && existencia <= minimo) return { texto: 'Bajo', clase: 'bajo' }
  return { texto: 'OK', clase: 'ok' }
}

export default function Productos({ soloConsulta = false }) {
  const [productos, setProductos] = useState([])
  const [busqueda, setBusqueda] = useState('')
  const [form, setForm] = useState(null) // null = formulario cerrado
  const [error, setError] = useState('')
  const [importando, setImportando] = useState(false)
  const [camara, setCamara] = useState(null) // 'buscar' | 'form' | null
  const buscadorRef = useRef(null)
  const nombreRef = useRef(null)

  // Cargar productos al abrir la pantalla
  useEffect(() => {
    obtenerProductos()
      .then(setProductos)
      .catch((e) => window.alert(`No se pudieron cargar los productos: ${e.message}`))
  }, [])

  // Lista filtrada por la búsqueda y ordenada por nombre
  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    const lista = q
      ? productos.filter(
          (p) =>
            p.nombre.toLowerCase().includes(q) ||
            (p.codigo || '').includes(q) ||
            (p.categoria || '').toLowerCase().includes(q),
        )
      : productos
    return [...lista].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  }, [productos, busqueda])

  const categorias = useMemo(
    () => [...new Set(productos.map((p) => p.categoria).filter(Boolean))].sort(),
    [productos],
  )

  const conAlerta = productos.filter((p) => estado(p).clase !== 'ok').length

  function abrirNuevo(codigo = '') {
    setError('')
    setForm({ ...VACIO, codigo })
  }

  function abrirEditar(p) {
    setError('')
    setForm({
      ...p,
      precio: String(p.precio),
      costo: p.costo === null || p.costo === undefined ? '' : String(p.costo),
      existencia: String(p.existencia),
      minimo: p.minimo ? String(p.minimo) : '',
    })
  }

  function cerrar() {
    setForm(null)
    setError('')
    setTimeout(() => buscadorRef.current?.focus(), 0)
  }

  // Si escaneas un código en el buscador y das Enter:
  // - si el producto existe, se abre para editarlo
  // - si no existe, se abre el formulario de producto nuevo con ese código
  function alPresionarTeclaBuscador(e) {
    if (e.key !== 'Enter' || soloConsulta) return
    const texto = busqueda.trim()
    if (!texto) return
    const encontrado = productos.find((p) => p.codigo === texto)
    if (encontrado) {
      abrirEditar(encontrado)
      setBusqueda('')
    } else if (/^\d{4,}$/.test(texto)) {
      abrirNuevo(texto)
      setBusqueda('')
    }
  }

  // Código leído con la cámara: en el buscador abre el producto (o uno nuevo con ese código);
  // en el formulario llena el campo de código
  function porCamara(codigo) {
    const donde = camara
    setCamara(null)
    if (donde === 'form') {
      setForm((f) => (f ? { ...f, codigo } : f))
      setTimeout(() => nombreRef.current?.focus(), 0)
      return null
    }
    const encontrado = productos.find((p) => p.codigo === codigo)
    if (soloConsulta) {
      setBusqueda(codigo)
      return null
    }
    if (encontrado) abrirEditar(encontrado)
    else abrirNuevo(codigo)
    return null
  }

  function cambiar(campo, valor) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  async function alGuardar(e) {
    e.preventDefault()
    const nombre = form.nombre.trim()
    const codigo = form.codigo.trim()
    const precio = Number(form.precio)
    const existencia = Number(form.existencia || 0)
    const minimo = Number(form.minimo || 0)
    const costo = String(form.costo ?? '').trim() === '' ? null : Number(form.costo)

    if (!nombre) return setError('Escribe el nombre del producto.')
    if (!(precio > 0)) return setError('El precio debe ser mayor a 0.')
    if (existencia < 0 || minimo < 0) return setError('La existencia y el mínimo no pueden ser negativos.')
    if (costo !== null && !(costo >= 0)) return setError('El costo no puede ser negativo.')
    if (form.unidad === 'pieza' && (!Number.isInteger(existencia) || !Number.isInteger(minimo))) {
      return setError('Los productos por pieza no llevan decimales en existencia ni en mínimo.')
    }
    if (codigo && productos.some((p) => p.codigo === codigo && p.id !== form.id)) {
      return setError('Ya existe otro producto con ese código de barras.')
    }

    try {
      const lista = await guardarProducto({
        ...form,
        codigo,
        nombre,
        categoria: form.categoria.trim(),
        precio,
        costo,
        existencia,
        minimo,
      })
      setProductos(lista)
      cerrar()
    } catch (err) {
      setError(err.message)
    }
  }

  async function alEliminar(p) {
    if (!window.confirm(`¿Eliminar "${p.nombre}"? Esta acción no se puede deshacer.`)) return
    try {
      setProductos(await eliminarProducto(p.id))
    } catch (err) {
      window.alert(`No se pudo eliminar: ${err.message}`)
    }
  }

  const esGranel = form?.unidad === 'kg'

  return (
    <section>
      <div className="encabezado">
        <div>
          <h1>Productos</h1>
          <p className="sub">
            {productos.length} productos
            {conAlerta > 0 && <span className="aviso"> · {conAlerta} con existencia baja o agotados</span>}
          </p>
        </div>
        {!soloConsulta && (
          <div className="acciones-encabezado">
            <button onClick={() => setImportando(true)}>Importar desde Excel</button>
            <button className="primario" onClick={() => abrirNuevo()}>
              + Nuevo producto
            </button>
          </div>
        )}
      </div>

      <div className="buscador-con-camara">
        <input
          ref={buscadorRef}
          className="buscador"
          autoFocus
          placeholder="Buscar por nombre, categoría o escanear código de barras…"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          onKeyDown={alPresionarTeclaBuscador}
        />
        <BotonCamara onClick={() => setCamara('buscar')} etiqueta="Buscar un producto con la cámara" />
      </div>

      {filtrados.length === 0 ? (
        <div className="vacio">
          {productos.length === 0
            ? soloConsulta
              ? 'Aún no hay productos.'
              : 'Aún no hay productos. Súbelos desde Excel, agrega uno con "+ Nuevo producto" o escanea un código en el buscador.'
            : 'Ningún producto coincide con la búsqueda.'}
        </div>
      ) : (
        <table className="tabla tarjetas">
          <thead>
            <tr>
              <th>Código</th>
              <th>Nombre</th>
              <th>Categoría</th>
              <th className="num">Precio</th>
              <th className="num">Existencia</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map((p) => {
              const est = estado(p)
              return (
                <tr key={p.id}>
                  <td className="codigo" data-label="Código">{p.codigo || '—'}</td>
                  <td className="celda-titulo">
                    {p.nombre}
                    {p.unidad === 'kg' && <span className="etiqueta">granel</span>}
                  </td>
                  <td data-label="Categoría">{p.categoria || '—'}</td>
                  <td className="num" data-label="Precio">
                    {dinero.format(p.precio)}
                    <span className="unidad">{p.unidad === 'kg' ? ' /kg' : ' c/u'}</span>
                  </td>
                  <td className="num" data-label="Existencia">{formatoCantidad(p.existencia, p.unidad)}</td>
                  <td data-label="Estado">
                    <span className={`estado ${est.clase}`}>{est.texto}</span>
                  </td>
                  {!soloConsulta && (
                  <td className="acciones">
                    <button onClick={() => abrirEditar(p)}>Editar</button>
                    <button className="peligro" onClick={() => alEliminar(p)}>
                      Eliminar
                    </button>
                  </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      {importando && (
        <ImportarProductos
          productos={productos}
          alTerminar={() => obtenerProductos().then(setProductos)}
          alCerrar={() => setImportando(false)}
        />
      )}

      {form && (
        <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && cerrar()}>
          <form className="ventana" onSubmit={alGuardar}>
            <h2>{form.id ? 'Editar producto' : 'Nuevo producto'}</h2>

            <label>
              Código de barras <small>(opcional, puedes escanearlo)</small>
              <span className="campo-con-camara">
                <input
                  autoFocus={!form.codigo}
                  value={form.codigo}
                  onChange={(e) => cambiar('codigo', e.target.value)}
                  onKeyDown={(e) => {
                    // El lector manda "Enter" al terminar: pasamos al nombre en vez de guardar
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      nombreRef.current?.focus()
                    }
                  }}
                />
                <BotonCamara
                  className="boton-camara chico"
                  onClick={() => setCamara('form')}
                  etiqueta="Leer el código con la cámara"
                />
              </span>
            </label>

            <label>
              Nombre *
              <input
                ref={nombreRef}
                autoFocus={!!form.codigo}
                value={form.nombre}
                onChange={(e) => cambiar('nombre', e.target.value)}
                placeholder="Ej. Coca-Cola 600 ml"
              />
            </label>

            <label>
              Categoría
              <input
                list="lista-categorias"
                value={form.categoria}
                onChange={(e) => cambiar('categoria', e.target.value)}
                placeholder="Ej. Refrescos, Granos, Lácteos"
              />
              <datalist id="lista-categorias">
                {categorias.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>

            <div className="fila">
              <span className="etiqueta-campo">Se vende por</span>
              <label className="opcion">
                <input
                  type="radio"
                  checked={!esGranel}
                  onChange={() => cambiar('unidad', 'pieza')}
                />
                Pieza
              </label>
              <label className="opcion">
                <input type="radio" checked={esGranel} onChange={() => cambiar('unidad', 'kg')} />
                Kilo (granel)
              </label>
            </div>

            <div className="columnas">
              <label>
                Precio {esGranel ? 'por kg' : 'por pieza'} *
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.precio}
                  onChange={(e) => cambiar('precio', e.target.value)}
                />
              </label>
              <label>
                Costo {esGranel ? 'por kg' : 'por pieza'}
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Lo que te cuesta"
                  value={form.costo}
                  onChange={(e) => cambiar('costo', e.target.value)}
                />
              </label>
              <label>
                Existencia ({esGranel ? 'kg' : 'piezas'})
                <input
                  type="number"
                  step={esGranel ? '0.001' : '1'}
                  min="0"
                  value={form.existencia}
                  onChange={(e) => cambiar('existencia', e.target.value)}
                />
              </label>
              <label>
                Mínimo para alerta
                <input
                  type="number"
                  step={esGranel ? '0.001' : '1'}
                  min="0"
                  value={form.minimo}
                  onChange={(e) => cambiar('minimo', e.target.value)}
                />
              </label>
            </div>

            <MargenProducto precio={form.precio} costo={form.costo} granel={esGranel} />

            {error && <p className="error">{error}</p>}

            <div className="botones">
              <button type="button" onClick={cerrar}>
                Cancelar
              </button>
              <button type="submit" className="primario">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
      {camara && (
        <EscanerCamara
          titulo={camara === 'form' ? 'Leer el código del producto' : 'Buscar con la cámara'}
          ayuda={
            camara === 'form'
              ? 'Apunta al código de barras del producto.'
              : 'Apunta al código: si el producto existe se abre, y si no, lo das de alta.'
          }
          onDetectar={porCamara}
          onCerrar={() => setCamara(null)}
        />
      )}
    </section>
  )
}

// Debajo del precio y el costo: cuánto se gana por pieza o por kilo
function MargenProducto({ precio, costo, granel }) {
  const p = Number(precio)
  if (String(costo ?? '').trim() === '' || !(p > 0)) {
    return <p className="nota-margen sub">Pon el costo para ver tus ganancias en Reportes.</p>
  }
  const c = Number(costo)
  const gana = p - c
  if (gana <= 0) {
    return <p className="nota-margen alerta">El costo es igual o mayor que el precio: con este producto no ganas.</p>
  }
  return (
    <p className="nota-margen">
      Ganas <strong>{dinero.format(gana)}</strong> {granel ? 'por kg' : 'por pieza'} ({Math.round((gana / p) * 100)}% del precio).
    </p>
  )
}
