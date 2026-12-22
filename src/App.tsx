import { useEffect, useMemo, useRef, useState } from 'react'
import 'animate.css'
import { Toaster } from 'sonner'
import { Hourglass, ListTree, Loader2, RefreshCw, Search, X } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusModal, type StatusModalType } from '@/components/StatusModal'
import { ThemeMenu } from '@/components/ThemeMenu'
import { ResumenTabla, WipTabla } from '@/components/WipTree'
import { cn } from '@/lib/utils'
import { CALENDAR_URL, PROJECT_CONFIG_URL } from '@/lib/api'
import { inputCls, useTheme } from '@/lib/ui'
import {
  abiertosHasta, alternarTipo, buildTree, dinero, edadCache, filasVisibles, filterRows, FILTROS_INICIALES, flatten, formatFecha, formatHoras, getWip, NIVELES, responsablesDe,
  fijarOrdenMonedas, resumenCsv, resumenPor, SIN_RESPONSABLE, sumTotals, TIPO_PLURAL, TIPOS, toCsv, validateFiltros, type Eje, type Filtros, type Tipo, type Vista, type WipResponse,
} from '@/lib/wip'
import { opcionesMoneda, useMonedas } from '@/lib/monedas'
import { MenuButton } from '@/components/MenuButton'
import { BotonCsv, BotonPdf, EncabezadoImpresion } from '@/components/Exportar'

type Modal = { isOpen: boolean; type: StatusModalType; title: string; message: string }
const REINTENTO_MS = 4000
const MAX_INTENTOS = 25 // ~2 min contando los 15 s que espera la API en cada intento

const VISTAS: { id: Vista; label: string }[] = [
  { id: 'pendiente', label: 'Pendiente' },
  { id: 'facturado', label: 'Facturado' },
  { id: 'todo', label: 'Todo' },
]
const VISTAS_TABLA: { id: 'arbol' | Eje; label: string }[] = [
  { id: 'arbol', label: 'Árbol' },
  { id: 'responsable', label: 'Por responsable' },
  { id: 'cliente', label: 'Por cliente' },
  { id: 'proyecto', label: 'Por proyecto' },
  { id: 'abogado', label: 'Por abogado' },
]
const miniLabel = 'text-[10px] font-semibold uppercase tracking-wide text-slate-500'
const segCls = (active: boolean) => cn('px-2.5 h-7 text-xs font-semibold rounded-md transition-all whitespace-nowrap',
  active ? 'bg-white text-theme-text shadow-sm border border-slate-200' : 'text-slate-500 hover:bg-theme-light border border-transparent')

function App() {
  const [theme, setTheme] = useTheme()
  const [organizationId, setOrganizationId] = useState<string | null>(null)
  const monedas = useMonedas(organizationId)
  fijarOrdenMonedas(monedas.monedas)
  const [statusModal, setStatusModal] = useState<Modal>({ isOpen: false, type: 'info', title: '', message: '' })

  useEffect(() => {
    const orgId = new URLSearchParams(window.location.search).get('organization_id')
    if (!orgId) setStatusModal({ isOpen: true, type: 'error', title: 'Error de Inicialización', message: 'No se detectó la organización relacionada. Es necesario incluir el parámetro "organization_id" en la URL.' })
    else setOrganizationId(orgId)
  }, [])

  // ── Filtros que van a la API (aplicados con "Aplicar"; la vista y el tipo cambian al momento) ──
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_INICIALES)
  const [borrador, setBorrador] = useState({ desde: '', hasta: '', moneda: '', origen: '' as Filtros['origen'] })
  const errorFechas = validateFiltros({ ...filtros, ...borrador })

  // ── Carga con reintento mientras ReportesSandbox prepara la copia ({ listo: false }) ──
  const [data, setData] = useState<WipResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [preparando, setPreparando] = useState(0)
  const [loadError, setLoadError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const load = (forzar = false) => {
    if (!organizationId) return
    controller.current?.abort(); window.clearTimeout(timer.current)
    const ctrl = new AbortController(); controller.current = ctrl
    setLoading(true); setLoadError(''); setPreparando(0)
    const attempt = async (n: number, conForzar: boolean) => {
      try {
        const result = await getWip(organizationId, filtros, { forzar: conForzar, signal: ctrl.signal })
        if (ctrl.signal.aborted) return
        if ('listo' in result) {
          if (n >= MAX_INTENTOS) { setLoading(false); setPreparando(0); setLoadError('El reporte sigue preparándose en el servidor. Intenta de nuevo en unos minutos.'); return }
          setPreparando(n)
          timer.current = window.setTimeout(() => void attempt(n + 1, false), REINTENTO_MS)
          return
        }
        setData(result); setLoading(false); setPreparando(0)
      } catch (error) {
        if (ctrl.signal.aborted || (error as Error)?.name === 'AbortError') return
        setLoading(false); setPreparando(0)
        setLoadError(error instanceof Error ? error.message : 'No se pudo cargar el WIP.')
      }
    }
    void attempt(1, forzar)
  }
  useEffect(() => { load() }, [organizationId, filtros]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { controller.current?.abort(); window.clearTimeout(timer.current) }, [])

  // ── Filtros en pantalla (acotan el árbol, los totales, los resúmenes y el CSV) ──
  const [texto, setTexto] = useState('')
  const [responsable, setResponsable] = useState('')
  const rows = useMemo(() => (data ? flatten(data) : []), [data])
  const responsables = useMemo(() => responsablesDe(rows), [rows])
  useEffect(() => { if (responsable && !responsables.includes(responsable)) setResponsable('') }, [responsables, responsable])
  const visibles = useMemo(() => filterRows(rows, { texto, responsable }), [rows, texto, responsable])
  const tree = useMemo(() => buildTree(visibles), [visibles, monedas]) // eslint-disable-line react-hooks/exhaustive-deps
  const totales = useMemo(() => sumTotals(visibles), [visibles, monedas]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Árbol: "ver hasta" un nivel, o abrir y cerrar fila por fila ──
  const [vista, setVista] = useState<'arbol' | Eje>('arbol')
  const [nivel, setNivel] = useState<number | null>(2)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [descCompleta, setDescCompleta] = useState(false)
  // Al cargar o al filtrar se vuelve al nivel elegido; si se abrió a mano, se conserva lo abierto.
  useEffect(() => { if (nivel !== null) setOpen(abiertosHasta(tree, nivel)) }, [tree]) // eslint-disable-line react-hooks/exhaustive-deps
  const verHasta = (n: number) => { setNivel(n); setOpen(abiertosHasta(tree, n)) }
  const toggle = (key: string) => { setNivel(null); setOpen(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n }) }
  const filas = useMemo(() => filasVisibles(tree, open), [tree, open])
  const resumen = useMemo(() => (vista === 'arbol' ? [] : resumenPor(visibles, vista)), [visibles, vista])

  const toggleTipo = (t: Tipo) => setFiltros(f => {
    const tipos = alternarTipo(f.tipos, t)
    return tipos === f.tipos ? f : { ...f, tipos }
  })
  const aplicar = () => { if (!errorFechas) setFiltros(f => ({ ...f, ...borrador })) }
  const pendientesDeAplicar = borrador.desde !== filtros.desde || borrador.hasta !== filtros.hasta || borrador.moneda !== filtros.moneda || borrador.origen !== filtros.origen
  const limpiar = () => { setBorrador({ desde: '', hasta: '', moneda: '', origen: '' }); setFiltros(FILTROS_INICIALES); setTexto(''); setResponsable('') }

  // CSV y PDF de lo que se ve: el detalle en el árbol, o el resumen elegido.
  const nombreExport = `WIP ${VISTAS.find(v => v.id === filtros.vista)?.label ?? ''}${vista === 'arbol' ? '' : ' ' + VISTAS_TABLA.find(v => v.id === vista)?.label.toLowerCase()} ${new Date().toISOString().slice(0, 10)}`
  const lineasImpresion = [
    [`Vista: ${VISTAS.find(v => v.id === filtros.vista)?.label}`, filtros.tipos.length ? filtros.tipos.map(t => TIPO_PLURAL[t]).join(', ') : 'Tiempos, gastos y fijos',
      (filtros.desde || filtros.hasta) && `Fechas: ${filtros.desde ? formatFecha(filtros.desde) : '…'} – ${filtros.hasta ? formatFecha(filtros.hasta) : '…'}`,
      filtros.moneda && `Moneda: ${filtros.moneda}`, filtros.origen && (filtros.origen === 'aptus' ? 'Capturado en Aptus' : 'Histórico de Books'),
      responsable && `Responsable: ${responsable}`, texto.trim() && `Búsqueda: "${texto.trim()}"`].filter(Boolean).join(' · '),
    `${vista === 'arbol' ? 'Detalle' : VISTAS_TABLA.find(v => v.id === vista)?.label} · ${visibles.length} de ${rows.length} registros`,
  ]

  function handleCancel() {
    const params = new URLSearchParams(window.location.search)
    const org = organizationId || params.get('organization_id') || ''
    try {
      const target = new URL(params.get('origin') || CALENDAR_URL)
      if (!target.searchParams.get('organization_id') && org) target.searchParams.set('organization_id', org)
      target.searchParams.set('_t', Date.now().toString())
      window.location.href = target.toString()
    } catch {
      window.location.href = `${CALENDAR_URL}?organization_id=${encodeURIComponent(org)}&_t=${Date.now()}`
    }
  }

  const sinResponsable = useMemo(() => {
    const r = visibles.filter(x => (x.responsable || SIN_RESPONSABLE) === SIN_RESPONSABLE)
    return r.length ? { clientes: new Set(r.map(x => x.cliente_id || x.cliente)).size, totales: sumTotals(r) } : null
  }, [visibles])

  return (
    <div className="min-h-screen bg-slate-50/50 p-2 sm:p-3 lg:p-4 print:p-0 flex justify-center items-start font-sans w-full">
      <Toaster position="top-center" richColors />
      <Card className="w-full bg-gradient-to-b from-[#F5F8FD] to-white border border-slate-200 rounded-[20px] overflow-hidden p-3 sm:p-4 print:p-0 print:border-0 print:shadow-none print:rounded-none print:bg-none print:bg-white relative animate__animated animate__fadeIn animate__faster">
        <div className="absolute top-[-10%] left-[-10%] w-[500px] h-[500px] bg-theme-from/5 rounded-full blur-[80px] animate-blob pointer-events-none z-0 print:hidden"></div>
        <div className="absolute top-0 left-0 right-0 h-15 bg-gradient-to-b from-theme-light to-transparent pointer-events-none z-0 print:hidden"></div>

        {/* ── ENCABEZADO ─────────────────────────────────────────────────── */}
        <div className="flex flex-wrap justify-between items-center mb-3 gap-3 relative z-10 print:hidden">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-theme-from to-theme-to flex items-center justify-center shrink-0 shadow-sm border border-black/5 text-white">
              <Hourglass className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">Trabajo en proceso (WIP)</h1>
                <ThemeMenu theme={theme} setTheme={setTheme} />
                <MenuButton />
              </div>
              <p className="text-slate-500 text-xs">Tiempos, gastos y honorarios fijos por moneda, responsable, cliente y proyecto</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" type="button" onClick={() => load(true)} disabled={loading || !organizationId}
              className="h-9 px-3 rounded-lg border-slate-200 text-slate-700 gap-2">
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />Actualizar de Books
            </Button>
            <Button variant="outline" type="button" onClick={handleCancel}
              className="h-9 px-4 rounded-lg border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-medium">
              Regresar
            </Button>
          </div>
        </div>

        {/* ── FILTROS (una barra) ─────────────────────────────────────────── */}
        <div className="relative z-10 border border-slate-200 rounded-xl bg-white px-3 py-2 mb-3 print:hidden">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex gap-1 bg-slate-50 p-0.5 rounded-lg border border-slate-200" role="radiogroup" aria-label="Qué mostrar">
              {VISTAS.map(v => <button key={v.id} type="button" role="radio" aria-checked={filtros.vista === v.id} className={segCls(filtros.vista === v.id)} onClick={() => setFiltros(f => ({ ...f, vista: v.id }))}>{v.label}</button>)}
            </div>
            <div className="flex gap-1 bg-slate-50 p-0.5 rounded-lg border border-slate-200" role="group" aria-label="Tipo">
              {TIPOS.map(t => {
                const on = !filtros.tipos.length || filtros.tipos.includes(t)
                return <button key={t} type="button" aria-pressed={on} className={segCls(on)} onClick={() => toggleTipo(t)}>{TIPO_PLURAL[t]}</button>
              })}
            </div>
            <label className="flex flex-col gap-0.5"><span className={miniLabel}>Desde</span>
              <Input type="date" className={cn(inputCls, 'h-8 w-36')} value={borrador.desde} onChange={e => setBorrador(b => ({ ...b, desde: e.target.value }))} /></label>
            <label className="flex flex-col gap-0.5"><span className={miniLabel}>Hasta</span>
              <Input type="date" className={cn(inputCls, 'h-8 w-36')} value={borrador.hasta} onChange={e => setBorrador(b => ({ ...b, hasta: e.target.value }))} /></label>
            <label className="flex flex-col gap-0.5"><span className={miniLabel}>Moneda</span>
              <select className={cn(inputCls, 'h-8 w-24 px-2 border')} value={borrador.moneda} onChange={e => setBorrador(b => ({ ...b, moneda: e.target.value }))}>
                <option value="">Todas</option>{opcionesMoneda(monedas, borrador.moneda).map(m => <option key={m}>{m}</option>)}
              </select></label>
            <label className="flex flex-col gap-0.5"><span className={miniLabel}>Origen</span>
              <select className={cn(inputCls, 'h-8 w-40 px-2 border')} value={borrador.origen} onChange={e => setBorrador(b => ({ ...b, origen: e.target.value as Filtros['origen'] }))}>
                <option value="">Aptus y Books</option><option value="aptus">Capturado en Aptus</option><option value="books">Histórico de Books</option>
              </select></label>
            <Button type="button" className="h-8" disabled={!pendientesDeAplicar || !!errorFechas || loading} onClick={aplicar}>Aplicar</Button>
            <Button type="button" variant="outline" className="h-8 border-slate-200" onClick={limpiar}>Limpiar</Button>
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input className={cn(inputCls, 'h-8 pl-8 pr-8')} placeholder="Buscar cliente, proyecto, abogado o descripción" value={texto} onChange={e => setTexto(e.target.value)} aria-label="Buscar" />
              {texto && <button type="button" aria-label="Borrar búsqueda" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" onClick={() => setTexto('')}><X className="w-4 h-4" /></button>}
            </div>
            <select className={cn(inputCls, 'h-8 w-52 px-2 border')} value={responsable} onChange={e => setResponsable(e.target.value)} aria-label="Responsable">
              <option value="">Todos los responsables</option>
              {responsables.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {errorFechas && <p role="alert" className="mt-1 text-xs text-red-700">{errorFechas}</p>}
        </div>

        {/* ── CONTENIDO ───────────────────────────────────────────────────── */}
        <div className="relative z-10 space-y-2">
          {loadError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 flex flex-wrap items-center justify-between gap-2">
              {loadError}
              <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => load()}><RefreshCw className="w-3.5 h-3.5" />Reintentar</Button>
            </div>
          )}
          {loading && (
            <p className="text-sm text-slate-600 flex items-center gap-2" role="status">
              <Loader2 className="w-4 h-4 animate-spin text-theme-text" />
              {preparando ? `El servidor está preparando el reporte con los datos de Books (intento ${preparando}). Se vuelve a consultar solo…` : 'Cargando WIP…'}
            </p>
          )}

          {data && (
            <div className={cn('space-y-2 transition-opacity', loading && 'opacity-50 pointer-events-none')} aria-busy={loading}>
              <EncabezadoImpresion titulo="Trabajo en proceso (WIP)" lineas={lineasImpresion} />
              {/* Totales por moneda (nunca se suman monedas distintas) */}
              <div className="flex flex-wrap gap-2">
                {totales.length ? totales.map(t => (
                  <div key={t.moneda} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border border-slate-200 rounded-lg bg-white px-3 py-1.5 text-[11px] text-slate-500">
                    <span className="text-sm font-bold text-slate-900 tabular-nums">{dinero(t.importe)} <span className="text-[10px] text-slate-500">{t.moneda}</span></span>
                    <span>Tiempos <b className="text-slate-700 tabular-nums">{dinero(t.importe_tiempo)}</b></span>
                    <span>Gastos <b className="text-slate-700 tabular-nums">{dinero(t.importe_gastos)}</b></span>
                    {!!t.importe_fijos && <span>Fijos <b className="text-slate-700 tabular-nums">{dinero(t.importe_fijos)}</b></span>}
                    <span className="tabular-nums">{formatHoras(t.horas)} h · {t.renglones} reg.</span>
                  </div>
                )) : <p className="text-sm text-slate-500">No hay registros con estos filtros.</p>}
              </div>

              {sinResponsable && (
                <p className="text-[11px] text-amber-800 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1">
                  {sinResponsable.clientes} cliente(s) sin responsable de {data.rol_responsable === 'cobranza' ? 'cobranza' : 'facturación'}
                  {' '}({sinResponsable.totales.map(t => `${dinero(t.importe)} ${t.moneda}`).join(' · ')}). Se asigna en{' '}
                  <a className="underline font-medium" href={`${PROJECT_CONFIG_URL}?organization_id=${encodeURIComponent(organizationId ?? '')}`}>Configuración del proyecto</a>.
                </p>
              )}

              {!!visibles.length && (
                <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex gap-1 bg-slate-50 p-0.5 rounded-lg border border-slate-200" role="tablist" aria-label="Vista">
                      {VISTAS_TABLA.map(v => <button key={v.id} type="button" role="tab" aria-selected={vista === v.id} className={segCls(vista === v.id)} onClick={() => setVista(v.id)}>{v.label}</button>)}
                    </div>
                    {vista === 'arbol' && (
                      <div className="flex items-center gap-1 bg-slate-50 p-0.5 rounded-lg border border-slate-200" role="group" aria-label="Ver hasta">
                        <span className="pl-2 pr-1 text-[11px] text-slate-500 flex items-center gap-1"><ListTree className="w-3.5 h-3.5" />Ver hasta</span>
                        {NIVELES.map((label, n) => <button key={label} type="button" aria-pressed={nivel === n} className={segCls(nivel === n)} onClick={() => verHasta(n)}>{label}</button>)}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500">{visibles.length} de {rows.length} registros</span>
                    {vista === 'arbol' && <Button variant="outline" size="sm" className="h-8 border-slate-200" aria-pressed={descCompleta} onClick={() => setDescCompleta(d => !d)}>{descCompleta ? 'Descripción en una línea' : 'Descripción completa'}</Button>}
                    <BotonCsv nombre={nombreExport} csv={() => (vista === 'arbol' ? toCsv(visibles) : resumenCsv(vista, resumen))} />
                    <BotonPdf titulo={nombreExport} />
                  </div>
                </div>
              )}

              {!!visibles.length && (vista === 'arbol'
                ? <WipTabla filas={filas} toggle={toggle} descCompleta={descCompleta} />
                : <ResumenTabla eje={vista} filas={resumen} />)}

              <p className="text-[11px] text-slate-500">
                Datos de Books {edadCache(data.cache?.edad_s)}{data.actualizando || data.cache?.actualizando ? ' (actualizándose en segundo plano)' : ''}.
                {' '}No se suman monedas distintas. Clic en una fila de grupo para abrirla o cerrarla.
                {!!data.omitidos?.duplicados_respaldados && ` ${data.omitidos.duplicados_respaldados} tiempo(s) respaldados en Books se muestran una sola vez, con su tarifa real.`}
                {' '}El ícono <span className="text-amber-600">ⓘ</span> marca tiempos históricos de Books valuados con la tarifa plana del proyecto.
                {' '}Solo consulta: desde aquí no se escribe en Aptus ni en Books.
              </p>
            </div>
          )}
        </div>
      </Card>

      <StatusModal
        isOpen={statusModal.isOpen}
        onClose={statusModal.type === 'error' && !organizationId ? undefined : () => setStatusModal(prev => ({ ...prev, isOpen: false }))}
        type={statusModal.type} title={statusModal.title} message={statusModal.message}
      />
    </div>
  )
}

export default App
