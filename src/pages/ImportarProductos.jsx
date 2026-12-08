import { useRef, useState } from 'react'
import { leerArchivo, descargar } from '../lib/excel.js'
import { revisar, importar, plantilla, exportar } from '../data/importar.js'
import Icono from '../components/Icono.jsx'

const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
const ESTADOS = {
  nuevo: { texto: 'Nuevo', clase: 'ok' },
  actualiza: { texto: 'Actualiza', clase: 'bajo' },
  error: { texto: 'Con error', clase: 'agotado' },
}

// Ventana para subir productos desde un Excel: plantilla → elegir archivo → revisar → importar
export default function ImportarProductos({ productos, alTerminar, alCerrar }) {
  const [revision, setRevision] = useState(null)
  const [archivo, setArchivo] = useState('')
  const [error, setError] = useState('')
  const [filtro, setFiltro] = useState('todos')
  const [subiendo, setSubiendo] = useState(false)
  const [resultado, setResultado] = useState(null)
  const [arrastrando, setArrastrando] = useState(false)
  const entrada = useRef(null)

  async function elegir(a) {
    if (!a) return
    setError('')
    setRevision(null)
    setArchivo(a.name)
    try {
      const filas = await leerArchivo(a)
      const r = revisar(filas, productos)
      if (r.error) return setError(r.error)
      if (r.renglones.length === 0) return setError('El archivo no tiene productos debajo de los títulos.')
      setRevision(r)
      setFiltro(r.errores ? 'error' : 'todos')
    } catch (e) {
      setError(e.message)
    }
  }

  async function confirmar() {
    setSubiendo(true)
    setError('')
    try {
      const r = await importar(revision.renglones)
      setResultado(r)
      alTerminar()
    } catch (e) {
      setError(e.message)
    } finally {
      setSubiendo(false)
    }
  }

  const validos = revision ? revision.nuevos + revision.actualiza : 0
  const visibles = revision ? revision.renglones.filter((r) => filtro === 'todos' || r.estado === filtro) : []

  if (resultado) {
    return (
      <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && alCerrar()}>
        <div className="ventana angosta centro">
          <h2>¡Listo!</h2>
          <p className="importe-resultado">
            {resultado.nuevos > 0 && (
              <span>
                <strong>{resultado.nuevos}</strong> {resultado.nuevos === 1 ? 'producto nuevo' : 'productos nuevos'}
              </span>
            )}
            {resultado.actualizados > 0 && (
              <span>
                <strong>{resultado.actualizados}</strong> {resultado.actualizados === 1 ? 'actualizado' : 'actualizados'}
              </span>
            )}
          </p>
          {revision?.errores > 0 && (
            <p className="sub">
              {revision.errores} {revision.errores === 1 ? 'renglón tenía' : 'renglones tenían'} errores y no se subieron.
              Corrígelos en tu Excel y vuelve a subirlo: lo que ya entró solo se actualiza, no se duplica.
            </p>
          )}
          <div className="botones">
            <button className="primario" autoFocus onClick={alCerrar}>
              Ver mis productos
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fondo" onKeyDown={(e) => e.key === 'Escape' && !subiendo && alCerrar()}>
      <div className="ventana importar">
        <div>
          <h2>Importar productos desde Excel</h2>
          <p className="sub">Llena la plantilla en Excel (o en Google Sheets) y súbela aquí. Puedes subir cientos de productos a la vez.</p>
        </div>

        {!revision && (
          <>
            <div className="pasos-importar">
              <div>
                <strong>1. Descarga la plantilla</strong>
                <p className="sub">Trae las columnas listas y una hoja con instrucciones.</p>
                <button onClick={() => descargar(plantilla(), 'plantilla-productos-orbe.xlsx')}>Descargar plantilla</button>
              </div>
              <div>
                <strong>2. Llénala</strong>
                <p className="sub">
                  Un producto por renglón. El lector de código de barras escribe directo en la celda: escanea una repisa
                  completa y luego llena nombres y precios.
                </p>
              </div>
              {productos.length > 0 && (
                <div>
                  <strong>¿Cambiar precios de muchos?</strong>
                  <p className="sub">Descarga tus productos, cambia los precios en Excel y vuelve a subir el archivo.</p>
                  <button onClick={() => descargar(exportar(productos), 'mis-productos-orbe.xlsx')}>Descargar mis productos</button>
                </div>
              )}
            </div>

            <label
              className={`zona-archivo${arrastrando ? ' arrastrando' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                setArrastrando(true)
              }}
              onDragLeave={() => setArrastrando(false)}
              onDrop={(e) => {
                e.preventDefault()
                setArrastrando(false)
                elegir(e.dataTransfer.files[0])
              }}
            >
              <Icono nombre="subir" tam={28} />
              <strong>3. Elige tu archivo o arrástralo aquí</strong>
              <span className="sub">Excel (.xlsx) o CSV</span>
              <input
                ref={entrada}
                type="file"
                accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                onChange={(e) => {
                  elegir(e.target.files[0])
                  e.target.value = ''
                }}
              />
            </label>
          </>
        )}

        {revision && (
          <>
            <div className="resumen-importar">
              <span className="archivo-nombre">{archivo}</span>
              <div className="pestanas">
                {[
                  ['todos', `Todos (${revision.renglones.length})`],
                  ['nuevo', `Nuevos (${revision.nuevos})`],
                  ['actualiza', `Se actualizan (${revision.actualiza})`],
                  ['error', `Con error (${revision.errores})`],
                ].map(([id, texto]) => (
                  <button key={id} type="button" className={filtro === id ? 'activo' : ''} onClick={() => setFiltro(id)}>
                    {texto}
                  </button>
                ))}
              </div>
            </div>
            {revision.actualiza > 0 && (
              <p className="sub">
                Los productos que ya existen cambian su nombre, precio, categoría, mínimo y costo. Su existencia no cambia
                (para sumar mercancía usa Entradas).
              </p>
            )}
            <div className="tabla-importar">
              <table className="tabla compacta">
                <thead>
                  <tr>
                    <th className="solo-escritorio">Renglón</th>
                    <th className="solo-escritorio">Código</th>
                    <th>Nombre</th>
                    <th className="num">Precio</th>
                    <th className="num">Existencia</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.slice(0, 300).map((r) => {
                    const est = ESTADOS[r.estado]
                    const d = r.datos
                    return (
                      <tr key={r.renglon}>
                        <td className="unidad solo-escritorio">{r.renglon}</td>
                        <td className="codigo solo-escritorio">{d.codigo || '—'}</td>
                        <td>
                          <span className="solo-movil unidad">Renglón {r.renglon}{d.codigo ? ` · ${d.codigo}` : ''}<br /></span>
                          {d.nombre || <span className="unidad">(sin nombre)</span>}
                          {(d.unidad || r.antes?.unidad) === 'kg' && <span className="etiqueta">granel</span>}
                          {r.errores.map((e) => (
                            <div key={e} className="error-renglon">
                              {e}
                            </div>
                          ))}
                          {r.estado === 'actualiza' && r.antes.precio !== d.precio && (
                            <div className="unidad">
                              Precio: {dinero.format(r.antes.precio)} → {dinero.format(d.precio)}
                            </div>
                          )}
                        </td>
                        <td className="num">{Number.isFinite(d.precio) ? dinero.format(d.precio) : '—'}</td>
                        <td className="num">
                          {r.estado === 'actualiza' ? <span className="unidad">sin cambio</span> : d.existencia ?? 0}
                        </td>
                        <td>
                          <span className={`estado ${est.clase}`}>{est.texto}</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {visibles.length > 300 && <p className="sub centro">Se muestran los primeros 300 de {visibles.length}.</p>}
              {visibles.length === 0 && <p className="sub centro">Nada en esta lista.</p>}
            </div>
            {revision.errores > 0 && validos > 0 && (
              <p className="sub">
                Los {revision.errores} renglones con error no se van a subir. Puedes corregirlos en tu Excel y subirlo otra vez después.
              </p>
            )}
          </>
        )}

        {error && <p className="error">{error}</p>}

        <div className="botones">
          {revision && (
            <button type="button" className="boton-izquierda" disabled={subiendo} onClick={() => setRevision(null)}>
              Elegir otro archivo
            </button>
          )}
          <button type="button" onClick={alCerrar} disabled={subiendo}>
            Cancelar
          </button>
          {revision && (
            <button type="button" className="primario" disabled={!validos || subiendo} onClick={confirmar}>
              {subiendo ? 'Subiendo…' : `Importar ${validos} ${validos === 1 ? 'producto' : 'productos'}`}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
