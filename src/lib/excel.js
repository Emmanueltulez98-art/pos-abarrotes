// Leer y crear archivos de Excel (.xlsx) y CSV sin librerías externas.
// Un .xlsx es un .zip con archivos XML adentro: aquí se abre y se arma a mano.

// ---------- Leer ----------

// Regresa los renglones de la primera hoja: [[celda, celda, ...], ...] (todo como texto)
export async function leerArchivo(archivo) {
  const nombre = archivo.name.toLowerCase()
  const bytes = new Uint8Array(await archivo.arrayBuffer())
  if (nombre.endsWith('.csv') || nombre.endsWith('.txt')) return leerCsv(bytes)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return leerXlsx(bytes)
  if (nombre.endsWith('.xls')) {
    throw new Error('Ese archivo es de Excel antiguo (.xls). En Excel usa "Guardar como" → "Libro de Excel (.xlsx)".')
  }
  throw new Error('Elige un archivo de Excel (.xlsx) o CSV.')
}

function leerCsv(bytes) {
  let texto = new TextDecoder('utf-8').decode(bytes)
  // Excel en Windows a veces guarda el CSV con acentos en otra codificación
  if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(bytes)
  texto = texto.replace(/^﻿/, '')
  const primera = texto.split(/\r?\n/)[0] || ''
  const cuenta = (c) => primera.split(c).length
  const sep = [';', '\t', ','].reduce((a, b) => (cuenta(b) > cuenta(a) ? b : a), ',')

  const filas = []
  let fila = []
  let celda = ''
  let comillas = false
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]
    if (comillas) {
      if (ch === '"' && texto[i + 1] === '"') {
        celda += '"'
        i++
      } else if (ch === '"') comillas = false
      else celda += ch
    } else if (ch === '"') comillas = true
    else if (ch === sep) {
      fila.push(celda)
      celda = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++
      fila.push(celda)
      filas.push(fila)
      fila = []
      celda = ''
    } else celda += ch
  }
  if (celda !== '' || fila.length) {
    fila.push(celda)
    filas.push(fila)
  }
  return filas
}

// Lee el índice del .zip y regresa una función para sacar cada archivo como texto
function abrirZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let fin = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      fin = i
      break
    }
  }
  if (fin < 0) throw new Error('El archivo no se pudo abrir. ¿Es un archivo de Excel (.xlsx)?')
  const total = dv.getUint16(fin + 10, true)
  let p = dv.getUint32(fin + 16, true)
  const entradas = {}
  const dec = new TextDecoder()
  for (let k = 0; k < total; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break
    const metodo = dv.getUint16(p + 10, true)
    const tam = dv.getUint32(p + 20, true)
    const n = dv.getUint16(p + 28, true)
    const extra = dv.getUint16(p + 30, true)
    const coment = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const nombre = dec.decode(bytes.subarray(p + 46, p + 46 + n))
    entradas[nombre] = { metodo, tam, local }
    p += 46 + n + extra + coment
  }

  return async function leer(nombre) {
    const e = entradas[nombre]
    if (!e) return null
    const n = dv.getUint16(e.local + 26, true)
    const extra = dv.getUint16(e.local + 28, true)
    const inicio = e.local + 30 + n + extra
    const datos = bytes.subarray(inicio, inicio + e.tam)
    if (e.metodo === 0) return dec.decode(datos)
    if (e.metodo !== 8) throw new Error('El archivo usa una compresión que no se puede leer.')
    const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    return dec.decode(await new Response(flujo).arrayBuffer())
  }
}

const xml = (texto) => new DOMParser().parseFromString(texto, 'application/xml')
const hijos = (nodo, nombre) => Array.from(nodo.getElementsByTagName(nombre))

// "BC12" -> 54 (columna, empezando en 0)
function columna(ref) {
  const letras = (ref.match(/^[A-Z]+/) || ['A'])[0]
  let n = 0
  for (const l of letras) n = n * 26 + (l.charCodeAt(0) - 64)
  return n - 1
}

async function leerXlsx(bytes) {
  const leer = abrirZip(bytes)

  // ¿Cuál es la primera hoja?
  let rutaHoja = 'xl/worksheets/sheet1.xml'
  const libro = await leer('xl/workbook.xml')
  const relaciones = await leer('xl/_rels/workbook.xml.rels')
  if (libro && relaciones) {
    const hoja = hijos(xml(libro), 'sheet')[0]
    const rid = hoja?.getAttribute('r:id') || hoja?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
    const rel = hijos(xml(relaciones), 'Relationship').find((r) => r.getAttribute('Id') === rid)
    if (rel) {
      const destino = rel.getAttribute('Target')
      rutaHoja = destino.startsWith('/') ? destino.slice(1) : `xl/${destino}`
    }
  }

  const compartidos = []
  const textoCompartidos = await leer('xl/sharedStrings.xml')
  if (textoCompartidos) {
    for (const si of hijos(xml(textoCompartidos), 'si')) {
      // Texto con formato viene en varios pedazos <r><t>; se juntan (sin la fonética <rPh>)
      compartidos.push(
        hijos(si, 't')
          .filter((t) => t.parentNode.nodeName !== 'rPh')
          .map((t) => t.textContent)
          .join(''),
      )
    }
  }

  const textoHoja = await leer(rutaHoja)
  if (!textoHoja) throw new Error('El archivo de Excel no tiene hojas.')
  const filas = []
  for (const row of hijos(xml(textoHoja), 'row')) {
    const r = Number(row.getAttribute('r')) - 1
    const fila = []
    let siguiente = 0
    for (const c of hijos(row, 'c')) {
      const ref = c.getAttribute('r')
      const col = ref ? columna(ref) : siguiente
      siguiente = col + 1
      const tipo = c.getAttribute('t')
      const v = c.getElementsByTagName('v')[0]?.textContent ?? ''
      let valor
      if (tipo === 's') valor = compartidos[Number(v)] ?? ''
      else if (tipo === 'inlineStr') valor = hijos(c, 't').map((t) => t.textContent).join('')
      else if (tipo === 'b') valor = v === '1' ? 'VERDADERO' : 'FALSO'
      else valor = v
      fila[col] = valor
    }
    filas[r >= 0 ? r : filas.length] = Array.from(fila, (x) => x ?? '')
  }
  return Array.from(filas, (x) => x ?? [])
}

// ---------- Crear ----------

const escapar = (t) =>
  String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

function letra(n) {
  let s = ''
  for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

// Hoja de cálculo: encabezados en negritas, anchos de columna, primer renglón fijo.
// columnas: [{ titulo, ancho, texto }] (texto = la columna se guarda como texto, para códigos de barras)
function hojaXml({ columnas, filas, listas = [] }) {
  const cols = columnas
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho || 14}" customWidth="1"${c.texto ? ' style="1"' : ''}/>`)
    .join('')
  const celda = (valor, i, r, estilo) => {
    if (valor === null || valor === undefined || valor === '') return ''
    const ref = `${letra(i)}${r}`
    if (typeof valor === 'number' && !columnas[i]?.texto) return `<c r="${ref}"${estilo}><v>${valor}</v></c>`
    return `<c r="${ref}" t="inlineStr"${estilo || (columnas[i]?.texto ? ' s="1"' : '')}><is><t xml:space="preserve">${escapar(valor)}</t></is></c>`
  }
  const encabezado = `<row r="1">${columnas.map((c, i) => celda(c.titulo, i, 1, ' s="2"')).join('')}</row>`
  const cuerpo = filas.map((f, j) => `<row r="${j + 2}">${f.map((v, i) => celda(v, i, j + 2, '')).join('')}</row>`).join('')
  const validaciones = listas.length
    ? `<dataValidations count="${listas.length}">${listas
        .map(
          (l) =>
            `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Valor no válido" error="${escapar(l.error)}" sqref="${l.rango}"><formula1>"${l.opciones.join(',')}"</formula1></dataValidation>`,
        )
        .join('')}</dataValidations>`
    : ''
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${cols}</cols><sheetData>${encabezado}${cuerpo}</sheetData>${validaciones}` +
    '</worksheet>'
  )
}

// Libro con una o varias hojas: [{ nombre, columnas, filas, listas }]
export function crearXlsx(hojas) {
  const archivos = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      hojas
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('') +
      '</Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      hojas.map((h, i) => `<sheet name="${escapar(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      hojas
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join('') +
      `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    // Estilos: 0 normal, 1 texto (@), 2 encabezado en negritas con fondo
    'xl/styles.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF14213D"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  }
  hojas.forEach((h, i) => {
    archivos[`xl/worksheets/sheet${i + 1}.xml`] = hojaXml(h)
  })
  return new Blob([zip(archivos)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

// ---------- Zip sin compresión ----------

const TABLA_CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(datos) {
  let c = 0xffffffff
  for (let i = 0; i < datos.length; i++) c = TABLA_CRC[(c ^ datos[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zip(archivos) {
  const enc = new TextEncoder()
  const partes = []
  const central = []
  let desplazamiento = 0
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const n = enc.encode(nombre)
    const datos = enc.encode(contenido)
    const crc = crc32(datos)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // nombres en UTF-8
    local.setUint16(8, 0, true) // sin compresión
    local.setUint16(10, 0, true)
    local.setUint16(12, 0x21, true) // 1 de enero de 1980
    local.setUint32(14, crc, true)
    local.setUint32(18, datos.length, true)
    local.setUint32(22, datos.length, true)
    local.setUint16(26, n.length, true)
    local.setUint16(28, 0, true)
    partes.push(new Uint8Array(local.buffer), n, datos)

    const c = new DataView(new ArrayBuffer(46))
    c.setUint32(0, 0x02014b50, true)
    c.setUint16(4, 20, true)
    c.setUint16(6, 20, true)
    c.setUint16(8, 0x0800, true)
    c.setUint16(10, 0, true)
    c.setUint16(12, 0, true)
    c.setUint16(14, 0x21, true)
    c.setUint32(16, crc, true)
    c.setUint32(20, datos.length, true)
    c.setUint32(24, datos.length, true)
    c.setUint16(28, n.length, true)
    c.setUint32(42, desplazamiento, true)
    central.push(new Uint8Array(c.buffer), n)
    desplazamiento += 30 + n.length + datos.length
  }
  const tamCentral = central.reduce((s, x) => s + x.length, 0)
  const fin = new DataView(new ArrayBuffer(22))
  fin.setUint32(0, 0x06054b50, true)
  fin.setUint16(8, Object.keys(archivos).length, true)
  fin.setUint16(10, Object.keys(archivos).length, true)
  fin.setUint32(12, tamCentral, true)
  fin.setUint32(16, desplazamiento, true)
  return new Blob([...partes, ...central, new Uint8Array(fin.buffer)])
}

// Descarga un Blob como archivo
export function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
