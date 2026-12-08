// Importar productos desde Excel: plantilla, lectura y revisión renglón por renglón.
import { supabase } from '../lib/supabase.js'
import { tiendaId } from './sesion.js'
import { crearXlsx } from '../lib/excel.js'

// Columnas de la plantilla. "claves" son los nombres de encabezado que se aceptan.
export const COLUMNAS = [
  { campo: 'codigo', titulo: 'Código de barras', ancho: 18, texto: true, claves: ['codigo', 'codigo de barras', 'cod barras', 'barras', 'sku', 'clave'] },
  { campo: 'nombre', titulo: 'Nombre', ancho: 34, claves: ['nombre', 'producto', 'descripcion', 'articulo'] },
  { campo: 'categoria', titulo: 'Categoría', ancho: 16, claves: ['categoria', 'departamento', 'familia', 'linea'] },
  { campo: 'unidad', titulo: 'Se vende por (pieza o kg)', ancho: 22, claves: ['se vende por', 'unidad', 'se vende por pieza o kg', 'venta por'] },
  { campo: 'precio', titulo: 'Precio de venta', ancho: 15, claves: ['precio de venta', 'precio', 'precio venta', 'pv'] },
  { campo: 'existencia', titulo: 'Existencia', ancho: 12, claves: ['existencia', 'existencias', 'cantidad', 'stock', 'inventario'] },
  { campo: 'minimo', titulo: 'Mínimo', ancho: 10, claves: ['minimo', 'existencia minima', 'stock minimo'] },
  { campo: 'costo', titulo: 'Costo', ancho: 10, claves: ['costo', 'precio de compra', 'costo unitario', 'compra'] },
]

const normal = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// "$1,234.50" -> 1234.5 ; "12,5" -> 12.5 ; "" -> null ; "abc" -> NaN
export function numero(valor) {
  let t = String(valor ?? '').trim().replace(/[$\s]/g, '')
  if (!t) return null
  if (t.includes(',') && t.includes('.')) t = t.replace(/,/g, '')
  else if (/^-?\d+,\d{1,3}$/.test(t) && !/^-?\d{1,3},\d{3}$/.test(t)) t = t.replace(',', '.')
  else t = t.replace(/,/g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

function unidadDe(valor) {
  const t = normal(valor)
  if (!t) return null
  if (['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos', 'granel', 'k'].includes(t)) return 'kg'
  if (['pieza', 'piezas', 'pz', 'pza', 'pzas', 'unidad', 'pieza s', 'c u', 'cu'].includes(t)) return 'pieza'
  return undefined // no válida
}

// Revisa el archivo leído. Regresa los renglones con su estado y un resumen.
export function revisar(filas, existentes) {
  // Encabezados: el primer renglón que tenga "nombre" y "precio"
  let fila0 = -1
  let mapa = {}
  for (let i = 0; i < Math.min(filas.length, 10); i++) {
    const m = {}
    ;(filas[i] || []).forEach((celda, col) => {
      const t = normal(celda)
      const c = COLUMNAS.find((x) => x.claves.includes(t))
      if (c && m[c.campo] === undefined) m[c.campo] = col
    })
    if (m.nombre !== undefined && m.precio !== undefined) {
      fila0 = i
      mapa = m
      break
    }
  }
  if (fila0 < 0) {
    return {
      error: 'No encontré las columnas "Nombre" y "Precio de venta" en el primer renglón. Usa la plantilla de Orbe o ponles esos títulos.',
    }
  }

  const porCodigo = new Map(existentes.filter((p) => p.codigo).map((p) => [p.codigo, p]))
  const porNombre = new Map()
  for (const p of existentes) if (!porNombre.has(p.nombre.toLowerCase())) porNombre.set(p.nombre.toLowerCase(), p)

  const vistosCodigo = new Map()
  const vistosNombre = new Map()
  const renglones = []
  for (let i = fila0 + 1; i < filas.length; i++) {
    const f = filas[i] || []
    const celda = (campo) => (mapa[campo] === undefined ? '' : String(f[mapa[campo]] ?? '').trim())
    if (COLUMNAS.every((c) => !celda(c.campo))) continue // renglón vacío

    const errores = []
    const codigo = celda('codigo').replace(/\.0+$/, '')
    const nombre = celda('nombre').replace(/\s+/g, ' ')
    const unidadTexto = celda('unidad')
    const unidad = unidadDe(unidadTexto)
    const precio = numero(celda('precio'))
    const existencia = numero(celda('existencia'))
    const minimo = numero(celda('minimo'))
    const costo = numero(celda('costo'))

    if (!nombre) errores.push('Falta el nombre')
    if (precio === null) errores.push('Falta el precio')
    else if (Number.isNaN(precio) || precio <= 0) errores.push('El precio debe ser un número mayor a 0')
    if (unidad === undefined) errores.push(`"${unidadTexto}" no es pieza ni kg`)
    if (/e\+/i.test(codigo)) errores.push('El código salió como 7.5E+12: en Excel pon la columna de código como Texto')
    else if (codigo && !/^[\w-]+$/.test(codigo)) errores.push('El código solo puede llevar números y letras')
    for (const [v, t] of [
      [existencia, 'La existencia'],
      [minimo, 'El mínimo'],
      [costo, 'El costo'],
    ]) {
      if (v !== null && (Number.isNaN(v) || v < 0)) errores.push(`${t} debe ser un número`)
    }

    const yaExiste = codigo ? porCodigo.get(codigo) : porNombre.get(nombre.toLowerCase())
    const unidadFinal = unidad || yaExiste?.unidad || 'pieza'
    if (!yaExiste && unidadFinal === 'pieza' && existencia && !Number.isInteger(existencia)) {
      errores.push('Un producto por pieza no lleva decimales en la existencia')
    }
    if (codigo) {
      if (vistosCodigo.has(codigo)) errores.push(`El código se repite (renglón ${vistosCodigo.get(codigo)})`)
      else vistosCodigo.set(codigo, i + 1)
    } else if (nombre) {
      const k = nombre.toLowerCase()
      if (vistosNombre.has(k)) errores.push(`El producto se repite (renglón ${vistosNombre.get(k)})`)
      else vistosNombre.set(k, i + 1)
    }

    renglones.push({
      renglon: i + 1,
      estado: errores.length ? 'error' : yaExiste ? 'actualiza' : 'nuevo',
      errores,
      antes: yaExiste || null,
      datos: {
        codigo,
        nombre,
        categoria: celda('categoria'),
        unidad,
        precio,
        existencia,
        minimo,
        costo,
      },
    })
  }

  return {
    columnasEncontradas: COLUMNAS.filter((c) => mapa[c.campo] !== undefined).map((c) => c.titulo),
    renglones,
    nuevos: renglones.filter((r) => r.estado === 'nuevo').length,
    actualiza: renglones.filter((r) => r.estado === 'actualiza').length,
    errores: renglones.filter((r) => r.estado === 'error').length,
  }
}

// Sube los renglones sin error. Todo o nada.
export async function importar(renglones) {
  const productos = renglones
    .filter((r) => r.estado !== 'error')
    .map(({ datos: d }) => ({
      codigo: d.codigo || null,
      nombre: d.nombre,
      categoria: d.categoria || null,
      unidad: d.unidad || null,
      precio: d.precio,
      existencia: d.existencia,
      minimo: d.minimo,
      costo: d.costo,
    }))
  const { data, error } = await supabase.rpc('importar_productos', { p_tienda: tiendaId(), p_productos: productos })
  if (error) {
    if (/importar_productos/i.test(error.message)) throw new Error('Falta correr el archivo 07_usuarios.sql en Supabase.')
    if (error.code === '23505') throw new Error('Dos productos quedaron con el mismo código de barras.')
    throw new Error(error.message)
  }
  return data
}

const columnasHoja = COLUMNAS.map(({ titulo, ancho, texto }) => ({ titulo, ancho, texto }))
const listaUnidad = [{ rango: 'D2:D5000', opciones: ['pieza', 'kg'], error: 'Escribe pieza o kg' }]

const INSTRUCCIONES = [
  ['Cómo llenar la hoja "Productos"'],
  [''],
  ['1. Un producto por renglón. No cambies los títulos del primer renglón.'],
  ['2. Obligatorios: Nombre y Precio de venta. Lo demás es opcional.'],
  ['3. Código de barras: puedes escanearlo directo en la celda con el lector.'],
  ['4. Se vende por: escribe pieza o kg (kg es para granel: frijol, azúcar, queso…). Si lo dejas vacío, se toma pieza.'],
  ['5. Existencia: cuántas piezas (o kilos) tienes hoy. Mínimo: con cuánto te avisa que hay que surtir.'],
  ['6. Costo: lo que te cuesta a ti. Sirve para calcular ganancias.'],
  [''],
  ['Si un producto ya existe en Orbe (mismo código, o mismo nombre si no tiene código),'],
  ['se actualizan su nombre, precio, categoría, mínimo y costo. Su existencia NO cambia:'],
  ['para sumar mercancía usa la sección Entradas.'],
  [''],
  ['Ejemplo:'],
  ['Código de barras', 'Nombre', 'Categoría', 'Se vende por (pieza o kg)', 'Precio de venta', 'Existencia', 'Mínimo', 'Costo'],
  ['7501000000001', 'Refresco de cola 600 ml', 'Refrescos', 'pieza', 20, 24, 6, 15.5],
  ['', 'Frijol negro', 'Granos', 'kg', 38, 10.5, 2, 30],
]

// Plantilla vacía para llenar
export function plantilla() {
  return crearXlsx([
    { nombre: 'Productos', columnas: columnasHoja, filas: [], listas: listaUnidad },
    { nombre: 'Instrucciones', columnas: [{ titulo: 'Orbe Tienda · Importar productos', ancho: 90 }], filas: INSTRUCCIONES },
  ])
}

// Mis productos en Excel (para revisar o cambiar precios y volver a subir)
export function exportar(productos) {
  const filas = productos.map((p) => [
    p.codigo || '',
    p.nombre,
    p.categoria || '',
    p.unidad,
    p.precio,
    p.existencia,
    p.minimo || '',
    p.costo ?? '',
  ])
  return crearXlsx([{ nombre: 'Productos', columnas: columnasHoja, filas, listas: listaUnidad }])
}
