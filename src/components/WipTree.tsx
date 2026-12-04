import { ChevronRight, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import { dinero, ESTADO_LABEL, formatFecha, formatHoras, TIPO_LABEL, totalesResumen, type Eje, type Estado, type Fila, type FilaResumen, type Nodo, type Renglon, type Tipo } from '@/lib/wip'

// Una sola tabla densa como el WIP original: niveles por color de fondo, sangría por nivel, clic en
// toda la fila para contraer. Encabezado fijo al hacer scroll dentro del recuadro.
const ESTADO_CLS: Record<Estado, string> = {
  sin_liberar: 'bg-red-50 text-red-700 border-red-200',
  liberado: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  en_prebill: 'bg-violet-50 text-violet-800 border-violet-200',
  sin_facturar: 'bg-amber-50 text-amber-800 border-amber-200',
  facturado: 'bg-slate-100 text-slate-600 border-slate-200',
}
// En la tabla va la versión corta; la completa queda en el title.
const ESTADO_CORTO: Record<Estado, string> = { sin_liberar: 'Sin liberar', liberado: 'Liberado', en_prebill: 'En Prebill', sin_facturar: 'Sin facturar', facturado: 'Facturado' }
const TIPO_CLS: Record<Tipo, string> = {
  tiempo: 'bg-blue-100 text-blue-700',
  gasto: 'bg-orange-100 text-orange-700',
  fijo: 'bg-violet-100 text-violet-700',
}
const NIVEL_CLS = [
  'bg-theme-from text-white font-bold text-[13px] hover:brightness-110',
  'bg-slate-200 text-slate-900 font-semibold hover:bg-slate-300/70',
  'bg-slate-100 text-slate-800 font-semibold hover:bg-slate-200/70',
  'bg-slate-50 text-slate-700 italic hover:bg-slate-100',
]
const num = 'px-2 text-right tabular-nums whitespace-nowrap'
const th = 'px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-left whitespace-nowrap'
const Moneda = ({ m, className }: { m: string; className?: string }) => <span className={cn('ml-1 text-[10px] font-semibold opacity-60', className)}>{m}</span>

const COLS: [string, string, string?][] = [
  ['Fecha', 'w-[84px]'], ['Abogado', 'w-[150px]'], ['Tipo', 'w-[70px]'], ['Estado', 'w-[96px]'], ['Prebill / factura', 'w-[124px]'],
  ['Descripción', ''], ['Horas', 'w-[64px]', 'text-right'], ['Tarifa', 'w-[124px]', 'text-right'], ['Importe', 'w-[150px]', 'text-right'],
]

function referencia(r: Renglon) {
  if (r.prebill) return { texto: `Prebill #${r.prebill.id}${r.prebill.factura ? ` · ${r.prebill.factura}` : ''}`, cls: 'text-theme-text font-semibold' }
  if (r.zoho_invoice_number) return { texto: r.zoho_invoice_number, cls: 'text-slate-700 font-semibold' }
  return { texto: '—', cls: 'text-slate-300' }
}

function FilaGrupo({ n, abierto, onToggle }: { n: Nodo; abierto: boolean; onToggle: () => void }) {
  return (
    <tr className={cn('cursor-pointer select-none', NIVEL_CLS[n.nivel])} onClick={onToggle}>
      <td colSpan={6} className="py-1 pr-2" style={{ paddingLeft: 6 + n.nivel * 20 }}>
        <button type="button" aria-expanded={abierto} className="inline-flex items-center gap-1.5 max-w-full text-left" onClick={e => { e.stopPropagation(); onToggle() }}>
          <ChevronRight className={cn('w-3.5 h-3.5 shrink-0 opacity-70 transition-transform', abierto && 'rotate-90')} />
          <span className="truncate">{n.nombre}</span>
          <span className="shrink-0 text-[10px] font-normal not-italic opacity-60">{n.total.renglones}</span>
        </button>
      </td>
      <td className={num}>{formatHoras(n.total.horas)}</td>
      <td />
      <td className={num}>{dinero(n.total.importe)}<Moneda m={n.total.moneda} /></td>
    </tr>
  )
}

function FilaRenglon({ r, descCompleta }: { r: Renglon; descCompleta: boolean }) {
  const ref = referencia(r)
  const desc = [r.tarea, r.descripcion].filter(Boolean).join(' · ')
  return (
    <tr className="bg-white hover:bg-theme-light/60 border-b border-slate-100 text-slate-700 align-top">
      <td className="px-2 py-1 tabular-nums whitespace-nowrap">{formatFecha(r.fecha)}</td>
      <td className="px-2 py-1 truncate" title={r.abogado ?? ''}>{r.abogado || <span className="text-slate-300">—</span>}</td>
      <td className="px-2 py-1 whitespace-nowrap">
        <span title={TIPO_LABEL[r.tipo] ?? r.tipo} className={cn('inline-block min-w-[18px] text-center text-[9px] font-bold rounded px-1 py-px', TIPO_CLS[r.tipo] ?? 'bg-slate-100 text-slate-600')}>{(TIPO_LABEL[r.tipo] ?? r.tipo).charAt(0)}</span>
        {r.origen === 'books' && <span title="Histórico de Books" className="ml-1 text-[9px] font-semibold text-slate-400">Books</span>}
      </td>
      <td className="px-2 py-1 whitespace-nowrap"><span title={ESTADO_LABEL[r.estado] ?? r.estado} className={cn('text-[10px] font-semibold rounded px-1.5 py-px border', ESTADO_CLS[r.estado] ?? ESTADO_CLS.sin_liberar)}>{ESTADO_CORTO[r.estado] ?? r.estado}</span></td>
      <td className={cn('px-2 py-1 truncate', ref.cls)} title={ref.texto}>{ref.texto}</td>
      <td className={cn('px-2 py-1 italic', descCompleta ? 'whitespace-normal break-words' : 'truncate')} title={descCompleta ? undefined : desc}>
        {desc || <span className="text-slate-400">(sin descripción)</span>}
      </td>
      <td className={cn(num, 'py-1')}>{r.tipo === 'tiempo' ? formatHoras(r.horas) : ''}</td>
      <td className={cn(num, 'py-1')}>
        {r.tarifa_referencia && <span title="Tiempo histórico de Books: se valúa con la tarifa plana del proyecto, como referencia." className="mr-1 inline-flex align-middle text-amber-600"><Info className="w-3 h-3" /></span>}
        {r.tarifa != null ? dinero(r.tarifa) : <span className="text-slate-300">—</span>}
      </td>
      <td className={cn(num, 'py-1 font-semibold text-slate-900')}>{dinero(r.importe)}<Moneda m={r.moneda} /></td>
    </tr>
  )
}

const marco = 'border border-slate-200 rounded-xl bg-white overflow-auto max-h-[calc(100vh-140px)] min-h-[320px]'

export function WipTabla({ filas, toggle, descCompleta }: { filas: Fila[]; toggle: (key: string) => void; descCompleta: boolean }) {
  return (
    <div className={marco}>
      <table className="w-full min-w-[1100px] table-fixed text-xs">
        <colgroup>{COLS.map(([t, w]) => <col key={t} className={w} />)}</colgroup>
        <thead className="sticky top-0 z-10 bg-white shadow-[0_1px_0_#e2e8f0]">
          <tr>{COLS.map(([t, , a]) => <th key={t} className={cn(th, a)}>{t}</th>)}</tr>
        </thead>
        <tbody>
          {filas.map(f => f.tipo === 'grupo'
            ? <FilaGrupo key={f.key} n={f.nodo} abierto={f.abierto} onToggle={() => toggle(f.key)} />
            : <FilaRenglon key={f.key} r={f.r} descCompleta={descCompleta} />)}
        </tbody>
      </table>
    </div>
  )
}

const EJE_TITULO: Record<Eje, string> = { responsable: 'Responsable', cliente: 'Cliente', proyecto: 'Proyecto', abogado: 'Abogado' }

// Resumen por responsable, cliente, proyecto o abogado: una fila por (moneda, valor) y el total de
// cada moneda al pie. Aquí sí se separan tiempos, gastos y fijos.
export function ResumenTabla({ eje, filas }: { eje: Eje; filas: FilaResumen[] }) {
  const totales = totalesResumen(filas)
  const head = ['Moneda', EJE_TITULO[eje], 'Registros', 'Horas', 'Tiempos', 'Gastos', 'Fijos', 'Total']
  return (
    <div className={marco}>
      <table className="w-full min-w-[900px] text-xs">
        <thead className="sticky top-0 z-10 bg-white shadow-[0_1px_0_#e2e8f0]">
          <tr>{head.map((h, i) => <th key={h} className={cn(th, i > 1 && 'text-right')}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {filas.map(f => (
            <tr key={`${f.moneda}|${f.nombre}|${f.detalle ?? ''}`} className="border-b border-slate-100 hover:bg-theme-light/60 text-slate-700">
              <td className="px-2 py-1 text-[10px] font-semibold text-slate-400 w-16">{f.moneda}</td>
              <td className="px-2 py-1">{f.nombre}{f.detalle && <span className="ml-1.5 text-[11px] text-slate-400">{f.detalle}</span>}</td>
              <td className={cn(num, 'py-1')}>{f.renglones}</td>
              <td className={cn(num, 'py-1')}>{formatHoras(f.horas)}</td>
              <td className={cn(num, 'py-1')}>{dinero(f.importe_tiempo)}</td>
              <td className={cn(num, 'py-1')}>{dinero(f.importe_gastos)}</td>
              <td className={cn(num, 'py-1')}>{dinero(f.importe_fijos)}</td>
              <td className={cn(num, 'py-1 font-semibold text-slate-900')}>{dinero(f.importe)}<Moneda m={f.moneda} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot className="sticky bottom-0 bg-slate-100 font-semibold text-slate-900 shadow-[0_-1px_0_#cbd5e1]">
          {totales.map(t => (
            <tr key={t.moneda}>
              <td className="px-2 py-1.5">{t.moneda}</td><td className="px-2 py-1.5">Total</td>
              <td className={num}>{t.renglones}</td><td className={num}>{formatHoras(t.horas)}</td>
              <td className={num}>{dinero(t.importe_tiempo)}</td><td className={num}>{dinero(t.importe_gastos)}</td><td className={num}>{dinero(t.importe_fijos)}</td>
              <td className={num}>{dinero(t.importe)}<Moneda m={t.moneda} /></td>
            </tr>
          ))}
        </tfoot>
      </table>
    </div>
  )
}
