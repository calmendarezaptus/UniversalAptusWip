import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const toModule = source => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText).toString('base64')
const read = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8')
const api = read('../src/lib/api.ts').replace('import.meta.env.DEV', 'true').replace('import.meta.env.VITE_API_BASE_URL', 'undefined').replace('import.meta.env.VITE_CALENDAR_URL', 'undefined').replace('import.meta.env.VITE_PROJECT_CONFIG_URL', 'undefined')
const lib = await import(toModule(read('../src/lib/wip.ts').replace("from './api'", `from '${toModule(api)}'`)))

const row = (o) => ({ id: o.id, tipo: 'tiempo', origen: 'aptus', estado: 'sin_liberar', fecha: '2026-11-01', cliente: 'Cliente A', cliente_id: '1', proyecto: 'P1', proyecto_id: 1, moneda: 'MXN', horas: 1, importe: 100, responsable: 'Ana', ...o })
const data = {
  reporte: 'wip', generado_en: '2026-11-14T00:00:00Z', renglones: 4, totales: [],
  responsables: [
    { responsable: 'Ana', totales: [], clientes: [{ cliente_id: '1', cliente: 'Cliente A', totales: [], proyectos: [{ proyecto_id: 1, proyecto: 'P1', totales: [], renglones: [
      row({ id: 'a1', horas: 1.25, importe: 100.1 }), row({ id: 'a2', tipo: 'gasto', horas: 0, importe: 0.2, descripcion: 'Copias Álvaro' }),
    ] }] }] },
    { responsable: 'Sin responsable', totales: [], clientes: [{ cliente_id: '2', cliente: 'Cliente B', totales: [], proyectos: [{ proyecto_id: null, proyecto: 'Sin proyecto', totales: [], renglones: [
      row({ id: 'b1', responsable: 'Sin responsable', cliente: 'Cliente B', cliente_id: '2', proyecto: 'Sin proyecto', proyecto_id: null, moneda: 'USD', importe: 50, origen: 'books', estado: 'sin_facturar' }),
      row({ id: 'b2', responsable: 'Sin responsable', cliente: 'Cliente B', cliente_id: '2', proyecto: 'Sin proyecto', proyecto_id: null, tipo: 'fijo', horas: 0, importe: 1000, fecha: '2026-11-05' }),
    ] }] }] },
  ],
}

test('buildQuery: pendiente por omisión, tipos solo si no son todos, fechas y forzar', () => {
  assert.equal(lib.buildQuery(lib.FILTROS_INICIALES), '?estado=pendiente')
  assert.equal(lib.buildQuery({ ...lib.FILTROS_INICIALES, vista: 'todo' }), '')
  assert.equal(lib.buildQuery({ ...lib.FILTROS_INICIALES, tipos: ['gasto', 'tiempo'], moneda: 'USD', desde: '2026-01-01', origen: 'books' }, true),
    '?estado=pendiente&tipo=tiempo%2Cgasto&origen=books&moneda=USD&desde=2026-01-01&forzar=1')
  assert.equal(lib.buildQuery({ ...lib.FILTROS_INICIALES, vista: 'facturado', tipos: ['tiempo', 'gasto', 'fijo'] }), '?estado=facturado')
  assert.equal(lib.validateFiltros({ ...lib.FILTROS_INICIALES, desde: '2026-02-01', hasta: '2026-01-01' }), 'La fecha inicial es posterior a la final.')
})

test('alternarTipo: pulsar quita; el último no se quita; todos = []', () => {
  assert.deepEqual(lib.alternarTipo([], 'tiempo'), ['gasto', 'fijo'])
  assert.deepEqual(lib.alternarTipo(['gasto', 'fijo'], 'tiempo'), [])
  const solo = ['gasto']
  assert.equal(lib.alternarTipo(solo, 'gasto'), solo)
  assert.deepEqual(lib.alternarTipo(['fijo'], 'tiempo'), ['tiempo', 'fijo'])
})

test('aplanar, agrupar y sumar por moneda sin mezclar', () => {
  const rows = lib.flatten(data)
  assert.equal(rows.length, 4)
  const tree = lib.buildTree(rows)
  // Moneda arriba (MXN primero), luego responsables con "Sin responsable" al final.
  assert.deepEqual(tree.map(m => [m.nombre, m.total.importe]), [['MXN', 1100.3], ['USD', 50]])
  assert.deepEqual(tree[0].hijos.map(r => r.nombre), ['Ana', 'Sin responsable'])
  assert.deepEqual(tree[0].hijos[0].total, { moneda: 'MXN', renglones: 2, horas: 1.25, importe_tiempo: 100.1, importe_gastos: 0.2, importe_fijos: 0, importe: 100.3 })
  assert.deepEqual(tree[1].hijos.map(r => [r.nombre, r.total.importe]), [['Sin responsable', 50]])
  const proyecto = tree[0].hijos[0].hijos[0].hijos[0]
  assert.equal(proyecto.nivel, 3)
  assert.deepEqual(proyecto.renglones.map(r => r.id), ['a1', 'a2']) // tiempos y luego gastos
  assert.deepEqual(lib.responsablesDe(rows), ['Ana', 'Sin responsable'])
})

test('renglones: tiempos, luego gastos y fijos; cada grupo por fecha ascendente', () => {
  const rows = [row({ id: 'g1', tipo: 'gasto', fecha: '2026-11-01' }), row({ id: 't2', fecha: '2026-11-09' }), row({ id: 'f1', tipo: 'fijo', fecha: '2026-10-01' }), row({ id: 't1', fecha: '2026-11-02' })]
  assert.deepEqual(lib.buildTree(rows)[0].hijos[0].hijos[0].hijos[0].renglones.map(r => r.id), ['t1', 't2', 'g1', 'f1'])
})

test('filas visibles y "ver hasta" cada nivel', () => {
  const tree = lib.buildTree(lib.flatten(data))
  const filas = n => lib.filasVisibles(tree, lib.abiertosHasta(tree, n))
  assert.deepEqual(filas(0).map(f => f.nodo.nombre), ['MXN', 'USD'])
  assert.deepEqual(filas(1).map(f => f.nodo.nombre), ['MXN', 'Ana', 'Sin responsable', 'USD', 'Sin responsable'])
  assert.equal(filas(3).filter(f => f.tipo === 'renglon').length, 0)
  const todo = filas(4)
  assert.equal(todo.filter(f => f.tipo === 'renglon').length, 4)
  assert.equal(new Set(todo.map(f => f.key)).size, todo.length) // claves únicas para React
  // Un nodo cerrado oculta todo lo de abajo aunque sus hijos sigan "abiertos".
  const abiertos = lib.abiertosHasta(tree, 4); abiertos.delete('m:MXN')
  assert.deepEqual(lib.filasVisibles(tree, abiertos).map(f => f.tipo === 'grupo' ? f.nodo.nombre : f.r.id).slice(0, 2), ['MXN', 'USD'])
})

test('resúmenes: por moneda, cliente sumado entre responsables, abogado vacío = "Sin abogado"', () => {
  const rows = [
    row({ id: '1', responsable: 'Ana', importe: 10, abogado: 'Luis' }), row({ id: '2', responsable: 'Beto', importe: 5, tipo: 'gasto', horas: 0 }),
    row({ id: '3', moneda: 'USD', importe: 7, abogado: 'Luis' }), row({ id: '4', proyecto: 'P2', proyecto_id: 2, importe: 1, abogado: 'Luis' }),
  ]
  assert.deepEqual(lib.resumenPor(rows, 'cliente').map(f => [f.moneda, f.nombre, f.importe, f.importe_gastos]), [['MXN', 'Cliente A', 16, 5], ['USD', 'Cliente A', 7, 0]])
  assert.deepEqual(lib.resumenPor(rows, 'abogado').map(f => [f.moneda, f.nombre, f.importe]), [['MXN', 'Luis', 11], ['MXN', 'Sin abogado', 5], ['USD', 'Luis', 7]])
  assert.deepEqual(lib.resumenPor(rows, 'proyecto').map(f => [f.nombre, f.detalle, f.importe]), [['P1', 'Cliente A', 15], ['P2', 'Cliente A', 1], ['P1', 'Cliente A', 7]])
  assert.deepEqual(lib.resumenPor(rows, 'responsable').map(f => f.nombre), ['Ana', 'Beto', 'Ana'])
  assert.deepEqual(lib.totalesResumen(lib.resumenPor(rows, 'abogado')).map(t => [t.moneda, t.renglones, t.importe, t.importe_gastos]), [['MXN', 3, 16, 5], ['USD', 1, 7, 0]])
  assert.equal(lib.dinero(-1234.5), '$-1,234.50')
})

test('filtro en pantalla: texto sin acentos y responsable', () => {
  const rows = lib.flatten(data)
  assert.deepEqual(lib.filterRows(rows, { texto: 'alvaro copias' }).map(r => r.id), ['a2'])
  assert.deepEqual(lib.filterRows(rows, { responsable: 'Sin responsable' }).map(r => r.id), ['b1', 'b2'])
  assert.equal(lib.filterRows(rows, { texto: 'cliente b', responsable: 'Ana' }).length, 0)
})

test('CSV: BOM, comillas escapadas y sin fórmulas', () => {
  const csv = lib.toCsv([row({ id: 'x', descripcion: '=HYPERLINK("http://x")', cliente: 'A, "B"' })])
  assert.ok(csv.startsWith('﻿Responsable,Cliente'))
  assert.ok(csv.includes('"A, ""B"""'))
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`))
})

test('getWip: { listo: false } se devuelve para reintentar; error de la API con su mensaje; forma inesperada falla', async () => {
  const original = globalThis.fetch
  const urls = []
  try {
    globalThis.fetch = async u => { urls.push(u); return new Response(JSON.stringify({ listo: false, actualizando: true }), { status: 200 }) }
    assert.deepEqual(await lib.getWip('636939444', lib.FILTROS_INICIALES), { listo: false, actualizando: true })
    assert.equal(urls[0], '/api/636939444/wip?estado=pendiente')
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Filtro inválido: estado.' }), { status: 400 })
    await assert.rejects(lib.getWip('1', lib.FILTROS_INICIALES), /Filtro inválido/)
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
    await assert.rejects(lib.getWip('1', lib.FILTROS_INICIALES), /inesperada/)
    globalThis.fetch = async () => { throw new TypeError('fail') }
    await assert.rejects(lib.getWip('1', lib.FILTROS_INICIALES), /conexión/)
  } finally { globalThis.fetch = original }
})

test('CSV del resumen: una fila por valor y el total de cada moneda', () => {
  const t = (moneda, nombre, importe, extra = {}) => ({ moneda, nombre, renglones: 1, horas: 2, importe_tiempo: importe, importe_gastos: 0, importe_fijos: 0, importe, ...extra })
  const lineas = lib.resumenCsv('cliente', [t('MXN', 'Avolar', 100), t('MXN', '=Cliente', 50, { detalle: 'P-1' }), t('USD', 'Go Sharp', 10)]).replace('﻿', '').split('\r\n')
  assert.equal(lineas[0], 'Moneda,Cliente,Detalle,Registros,Horas,Tiempos,Gastos,Fijos,Total')
  assert.equal(lineas[2], "MXN,'=Cliente,P-1,1,2,50,0,0,50")
  assert.deepEqual(lineas.slice(4), ['MXN,Total,,2,4,150,0,0,150', 'USD,Total,,1,2,10,0,0,10'])
})

test('orden de monedas: primero la base del despacho (DOP en Ríos Legal); sin datos, MXN, USD, EUR', () => {
  const t = m => ({ moneda: m, tipo: 'tiempo', horas: 1, importe: 1 })
  assert.deepEqual(lib.sumTotals([t('USD'), t('DOP'), t('MXN')]).map(x => x.moneda), ['MXN', 'USD', 'DOP'])
  lib.fijarOrdenMonedas(['DOP', 'USD'])
  assert.deepEqual(lib.sumTotals([t('USD'), t('MXN'), t('DOP')]).map(x => x.moneda), ['DOP', 'USD', 'MXN'])
  lib.fijarOrdenMonedas([])
  assert.deepEqual(lib.sumTotals([t('USD'), t('DOP')]).map(x => x.moneda), ['DOP', 'USD'])
  lib.fijarOrdenMonedas(['MXN', 'USD', 'EUR'])
})
