import { API_BASE } from './api'

// Reporte WIP de ReportesSandbox vía aptus_report_services (solo lectura). La API agrupa
// Responsable → Cliente → Proyecto; aquí se aplana para filtrar en pantalla (texto, responsable) y se
// vuelve a agrupar con los mismos totales por moneda.
export type Tipo = 'tiempo' | 'gasto' | 'fijo'
export type Origen = 'aptus' | 'books'
export type Estado = 'sin_liberar' | 'liberado' | 'en_prebill' | 'sin_facturar' | 'facturado'

export interface Renglon {
  id: string; tipo: Tipo; origen: Origen; estado: Estado; fecha: string
  cliente_id?: string | null; cliente: string; proyecto_id?: number | null; zoho_project_id?: string | null; proyecto: string
  moneda: string; abogado?: string | null; abogado_id?: number | null; horas: number; tarifa?: number | null; importe: number
  tarifa_referencia?: boolean; descripcion?: string | null; tarea?: string | null; responsable: string
  prebill?: { id: number; status: string; factura?: string | null } | null
  zoho_invoice_number?: string | null
}
export interface Total { moneda: string; renglones: number; horas: number; importe_tiempo: number; importe_gastos: number; importe_fijos: number; importe: number }
interface ApiProyecto { proyecto_id?: number | null; zoho_project_id?: string | null; proyecto: string; totales: Total[]; renglones: Renglon[] }
interface ApiCliente { cliente_id?: string | null; cliente: string; totales: Total[]; proyectos: ApiProyecto[] }
export interface WipResponse {
  reporte: 'wip'; generado_en: string; actualizando?: boolean
  cache?: { books_cargado_en?: string; edad_s?: number; vigencia_s?: number; actualizando?: boolean }
  rol_responsable?: string; renglones: number; omitidos?: { duplicados_respaldados?: number; no_facturables?: number }
  totales: Total[]; responsables: { responsable: string; totales: Total[]; clientes: ApiCliente[] }[]
}
export interface Pendiente { listo: false; actualizando?: boolean }

// ── Filtros que van a la API ──
export type Vista = 'pendiente' | 'todo' | 'facturado'
export interface Filtros { vista: Vista; tipos: Tipo[]; origen: '' | Origen; moneda: string; desde: string; hasta: string }
export const FILTROS_INICIALES: Filtros = { vista: 'pendiente', tipos: [], origen: '', moneda: '', desde: '', hasta: '' }
export const TIPOS: Tipo[] = ['tiempo', 'gasto', 'fijo']

// [] = todos. Pulsar un tipo activo lo quita; el último activo no se puede quitar (devuelve el mismo arreglo).
export function alternarTipo(tipos: Tipo[], t: Tipo): Tipo[] {
  const activos = tipos.length ? tipos : TIPOS
  const next = activos.includes(t) ? activos.filter(x => x !== t) : [...activos, t]
  if (!next.length) return tipos
  return next.length === TIPOS.length ? [] : TIPOS.filter(x => next.includes(x))
}

export function buildQuery(f: Filtros, forzar = false): string {
  const q = new URLSearchParams()
  if (f.vista === 'pendiente') q.set('estado', 'pendiente')
  if (f.vista === 'facturado') q.set('estado', 'facturado')
  if (f.tipos.length && f.tipos.length < TIPOS.length) q.set('tipo', TIPOS.filter(t => f.tipos.includes(t)).join(','))
  if (f.origen) q.set('origen', f.origen)
  if (f.moneda) q.set('moneda', f.moneda)
  if (f.desde) q.set('desde', f.desde)
  if (f.hasta) q.set('hasta', f.hasta)
  if (forzar) q.set('forzar', '1')
  const s = q.toString()
  return s ? '?' + s : ''
}

export function validateFiltros(f: Filtros): string | null {
  if (f.desde && f.hasta && f.desde > f.hasta) return 'La fecha inicial es posterior a la final.'
  return null
}

// ── Lectura ──
const isPendiente = (d: unknown): d is Pendiente => !!d && typeof d === 'object' && (d as { listo?: unknown }).listo === false
const isWip = (d: unknown): d is WipResponse => !!d && typeof d === 'object' && (d as WipResponse).reporte === 'wip' && Array.isArray((d as WipResponse).responsables)

export async function getWip(org: string, f: Filtros, { forzar = false, signal }: { forzar?: boolean; signal?: AbortSignal } = {}): Promise<WipResponse | Pendiente> {
  let response: Response
  try { response = await fetch(`${API_BASE}/${encodeURIComponent(org)}/wip${buildQuery(f, forzar)}`, { signal }) }
  catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error
    throw new Error('No hay conexión con el servicio de reportes.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'No se pudo cargar el WIP.')
  if (isPendiente(data)) return data
  if (!isWip(data)) throw new Error('Respuesta inesperada del servicio de reportes.')
  return data
}

// ── Aplanar, filtrar en pantalla y volver a agrupar ──
export function flatten(data: WipResponse): Renglon[] {
  return data.responsables.flatMap(r => r.clientes.flatMap(c => c.proyectos.flatMap(p => p.renglones.map(x => ({
    ...x, responsable: x.responsable || r.responsable, cliente: x.cliente || c.cliente, cliente_id: x.cliente_id ?? c.cliente_id ?? null,
    proyecto: x.proyecto || p.proyecto, proyecto_id: x.proyecto_id ?? p.proyecto_id ?? null, zoho_project_id: x.zoho_project_id ?? p.zoho_project_id ?? null,
  })))))
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export function filterRows(rows: Renglon[], { texto = '', responsable = '' }: { texto?: string; responsable?: string }): Renglon[] {
  const words = norm(texto.trim()).split(/\s+/).filter(Boolean)
  return rows.filter(r => {
    if (responsable && r.responsable !== responsable) return false
    if (!words.length) return true
    const hay = norm([r.cliente, r.proyecto, r.abogado, r.descripcion, r.tarea, r.prebill?.factura, r.zoho_invoice_number].filter(Boolean).join(' '))
    return words.every(w => hay.includes(w))
  })
}

const round2 = (n: number) => Math.round(n * 100) / 100
export function sumTotals(rows: Renglon[]): Total[] {
  const map = new Map<string, Total>()
  for (const r of rows) {
    const t = map.get(r.moneda) ?? { moneda: r.moneda, renglones: 0, horas: 0, importe_tiempo: 0, importe_gastos: 0, importe_fijos: 0, importe: 0 }
    t.renglones += 1
    t.horas += Number(r.horas) || 0
    const imp = Number(r.importe) || 0
    if (r.tipo === 'tiempo') t.importe_tiempo += imp
    else if (r.tipo === 'gasto') t.importe_gastos += imp
    else t.importe_fijos += imp
    t.importe += imp
    map.set(r.moneda, t)
  }
  return [...map.values()]
    .map(t => ({ ...t, horas: round2(t.horas), importe_tiempo: round2(t.importe_tiempo), importe_gastos: round2(t.importe_gastos), importe_fijos: round2(t.importe_fijos), importe: round2(t.importe) }))
    .sort((a, b) => byMoneda(a.moneda, b.moneda))
}

// ── Árbol como el WIP original: Moneda → Responsable → Cliente → Proyecto → renglones ──
// Cada bloque es de una sola moneda, así que cada nodo lleva un solo total (nunca se suman monedas).
export type Nivel = 0 | 1 | 2 | 3
export interface Nodo { key: string; nivel: Nivel; nombre: string; total: Total; hijos: Nodo[]; renglones: Renglon[] }

export const SIN_RESPONSABLE = 'Sin responsable'
function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) { const k = key(r); const list = m.get(k); if (list) list.push(r); else m.set(k, [r]) }
  return m
}
const byName = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' })
// Orden de las monedas: primero la base del despacho (DOP en Ríos Legal); sin datos, MXN, USD, EUR como antes.
let ORDEN_MONEDA: string[] = ['MXN', 'USD', 'EUR']
export const fijarOrdenMonedas = (lista: readonly string[]) => { if (lista.length) ORDEN_MONEDA = [...lista] }
function byMoneda(a: string, b: string) { return (ORDEN_MONEDA.indexOf(a) + 1 || 99) - (ORDEN_MONEDA.indexOf(b) + 1 || 99) || a.localeCompare(b) }
const byResponsable = (a: string, b: string) => (a === SIN_RESPONSABLE ? 1 : 0) - (b === SIN_RESPONSABLE ? 1 : 0) || byName(a, b)
const ORDEN_TIPO: Record<string, number> = { tiempo: 0, gasto: 1, fijo: 2 }
// Como el original: primero tiempos, luego gastos (y fijos); cada grupo por fecha ascendente.
const byRenglon = (a: Renglon, b: Renglon) => (ORDEN_TIPO[a.tipo] ?? 9) - (ORDEN_TIPO[b.tipo] ?? 9) || a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id)
const claveProyecto = (r: Renglon) => String(r.proyecto_id ?? r.zoho_project_id ?? r.proyecto)

function nodo(key: string, nivel: Nivel, nombre: string, rows: Renglon[], hijos: Nodo[], renglones: Renglon[] = []): Nodo {
  return { key, nivel, nombre, total: sumTotals(rows)[0], hijos, renglones }
}

export function buildTree(rows: Renglon[]): Nodo[] {
  return [...groupBy(rows, r => r.moneda)].sort(([a], [b]) => byMoneda(a, b)).map(([moneda, mRows]) => {
    const k0 = 'm:' + moneda
    const responsables = [...groupBy(mRows, r => r.responsable || SIN_RESPONSABLE)].sort(([a], [b]) => byResponsable(a, b)).map(([resp, rRows]) => {
      const k1 = `${k0}|r:${resp}`
      const clientes = [...groupBy(rRows, r => r.cliente_id || r.cliente)].map(([ck, cRows]) => {
        const k2 = `${k1}|c:${ck}`
        const proyectos = [...groupBy(cRows, claveProyecto)].map(([pk, pRows]) => nodo(`${k2}|p:${pk}`, 3, pRows[0].proyecto, pRows, [], [...pRows].sort(byRenglon)))
        return nodo(k2, 2, cRows[0].cliente, cRows, proyectos.sort((a, b) => byName(a.nombre, b.nombre)))
      })
      return nodo(k1, 1, resp, rRows, clientes.sort((a, b) => byName(a.nombre, b.nombre)))
    })
    return nodo(k0, 0, moneda, mRows, responsables)
  })
}

// Filas que se ven con los nodos abiertos (un nodo cerrado oculta todo lo de abajo).
export type Fila = { tipo: 'grupo'; key: string; nodo: Nodo; abierto: boolean } | { tipo: 'renglon'; key: string; r: Renglon }
export function filasVisibles(tree: Nodo[], abiertos: Set<string>): Fila[] {
  const out: Fila[] = []
  const walk = (n: Nodo) => {
    const abierto = abiertos.has(n.key)
    out.push({ tipo: 'grupo', key: n.key, nodo: n, abierto })
    if (!abierto) return
    n.hijos.forEach(walk)
    for (const r of n.renglones) out.push({ tipo: 'renglon', key: `${n.key}|${r.id}`, r })
  }
  tree.forEach(walk)
  return out
}

// "Ver hasta": 0 = solo monedas, 1 = responsables, 2 = clientes, 3 = proyectos, 4 = renglones.
export const NIVELES = ['Moneda', 'Responsable', 'Cliente', 'Proyecto', 'Renglones'] as const
export function abiertosHasta(tree: Nodo[], hasta: number): Set<string> {
  const s = new Set<string>()
  const walk = (n: Nodo) => { if (n.nivel < hasta) { s.add(n.key); n.hijos.forEach(walk) } }
  tree.forEach(walk)
  return s
}

// ── Resúmenes (las tablas de abajo del original), por moneda ──
export type Eje = 'responsable' | 'cliente' | 'proyecto' | 'abogado'
export interface FilaResumen extends Total { nombre: string; detalle?: string }
const EJE: Record<Eje, { key: (r: Renglon) => string; nombre: (r: Renglon) => string; detalle?: (r: Renglon) => string }> = {
  responsable: { key: r => r.responsable || SIN_RESPONSABLE, nombre: r => r.responsable || SIN_RESPONSABLE },
  cliente: { key: r => r.cliente_id || r.cliente, nombre: r => r.cliente },
  proyecto: { key: r => `${r.cliente_id || r.cliente}|${claveProyecto(r)}`, nombre: r => r.proyecto, detalle: r => r.cliente },
  abogado: { key: r => r.abogado || '', nombre: r => r.abogado || 'Sin abogado' },
}
// El mismo cliente con varios responsables se suma en una sola fila (la API lo repite bajo cada uno).
export function resumenPor(rows: Renglon[], eje: Eje): FilaResumen[] {
  const def = EJE[eje]
  return [...groupBy(rows, r => `${r.moneda}\u0000${def.key(r)}`).values()]
    .map(g => ({ ...sumTotals(g)[0], nombre: def.nombre(g[0]), ...(def.detalle ? { detalle: def.detalle(g[0]) } : {}) }))
    .sort((a, b) => byMoneda(a.moneda, b.moneda) || (eje === 'responsable' ? byResponsable(a.nombre, b.nombre) : byName(a.nombre, b.nombre)) || byName(a.detalle ?? '', b.detalle ?? ''))
}

// Total por moneda de un resumen (pie de la tabla).
export function totalesResumen(filas: Total[]): Total[] {
  const campos = ['renglones', 'horas', 'importe_tiempo', 'importe_gastos', 'importe_fijos', 'importe'] as const
  const m = new Map<string, Total>()
  for (const f of filas) {
    const t = m.get(f.moneda) ?? { moneda: f.moneda, renglones: 0, horas: 0, importe_tiempo: 0, importe_gastos: 0, importe_fijos: 0, importe: 0 }
    for (const c of campos) t[c] = round2(t[c] + f[c])
    m.set(f.moneda, t)
  }
  return [...m.values()].sort((a, b) => byMoneda(a.moneda, b.moneda))
}

export const responsablesDe =(rows: Renglon[]) => [...new Set(rows.map(r => r.responsable || SIN_RESPONSABLE))].sort(byResponsable)

// ── Presentación ──
export const ESTADO_LABEL: Record<Estado, string> = {
  sin_liberar: 'Sin liberar', liberado: 'Liberado', en_prebill: 'En Prebill', sin_facturar: 'Sin facturar (Books)', facturado: 'Facturado',
}
export const TIPO_LABEL: Record<Tipo, string> = { tiempo: 'Tiempo', gasto: 'Gasto', fijo: 'Honorario fijo' }
export const TIPO_PLURAL: Record<Tipo, string> = { tiempo: 'Tiempos', gasto: 'Gastos', fijo: 'Fijos' }

export function formatMoney(n: number, moneda?: string) {
  const s = (Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return moneda ? `${s} ${moneda}` : s
}
// Como el original: "$1,234.56" (el signo va después del $); el código de moneda se pone aparte.
export const dinero = (n: number) => '$' + formatMoney(n)
export const formatHoras = (n: number) => (Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
export function formatFecha(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split('-')
  return y && m && d ? `${d}/${m}/${y}` : iso
}
export function edadCache(segundos?: number) {
  if (segundos == null || !Number.isFinite(segundos)) return ''
  if (segundos < 90) return 'hace un momento'
  const min = Math.round(segundos / 60)
  if (min < 90) return `hace ${min} min`
  return `hace ${Math.round(min / 60)} h`
}

// Resumen por responsable, cliente, proyecto o abogado, con el total de cada moneda al final.
export function resumenCsv(eje: Eje, filas: FilaResumen[]): string {
  const titulo: Record<Eje, string> = { responsable: 'Responsable', cliente: 'Cliente', proyecto: 'Proyecto', abogado: 'Abogado' }
  const fila = (nombre: string, detalle: string, t: Total) => [t.moneda, nombre, detalle, t.renglones, t.horas, t.importe_tiempo, t.importe_gastos, t.importe_fijos, t.importe]
  return toCsvGenerico(['Moneda', titulo[eje], 'Detalle', 'Registros', 'Horas', 'Tiempos', 'Gastos', 'Fijos', 'Total'],
    [...filas.map(f => fila(f.nombre, f.detalle ?? '', f)), ...totalesResumen(filas).map(t => fila('Total', '', t))])
}
// CSV con BOM para que Excel respete acentos. Separador coma; comillas dobles escapadas.
// Texto que empieza con = + - @ se antepone con ' para que Excel no lo tome como fórmula.
function toCsvGenerico(head: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let s = String(v ?? '')
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '﻿' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n')
}

// Detalle: una fila por renglón.
export function toCsv(rows: Renglon[]): string {
  const cols: [string, (r: Renglon) => unknown][] = [
    ['Responsable', r => r.responsable], ['Cliente', r => r.cliente], ['Proyecto', r => r.proyecto], ['Fecha', r => r.fecha],
    ['Tipo', r => TIPO_LABEL[r.tipo] ?? r.tipo], ['Origen', r => r.origen === 'aptus' ? 'Aptus' : 'Books'], ['Estado', r => ESTADO_LABEL[r.estado] ?? r.estado],
    ['Abogado', r => r.abogado ?? ''], ['Tarea', r => r.tarea ?? ''], ['Descripción', r => r.descripcion ?? ''], ['Horas', r => r.horas],
    ['Tarifa', r => r.tarifa ?? ''], ['Tarifa de referencia', r => r.tarifa_referencia ? 'Sí' : ''], ['Importe', r => r.importe], ['Moneda', r => r.moneda],
    ['Prebill', r => r.prebill?.id ?? ''], ['Factura', r => r.prebill?.factura ?? r.zoho_invoice_number ?? ''],
  ]
  return toCsvGenerico(cols.map(c => c[0]), rows.map(r => cols.map(([, f]) => f(r))))
}
