import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { t } from '@horun/design-system'
import { ApiError } from '../api/client'
import {
  studyApi,
  type ChemNormalize,
  type ChemPrep,
  type ChemPrepIn,
  type ChemRun,
  type PlsCv,
  type PlsTarget,
  type StudyClasses,
} from '../api/postrun'
import { materialColor } from '../lib/postrunColors'
import { replicateGroups, sampleOf } from '../lib/replicates'
import { PostRunLinesPlot, type LineSeries } from './PostRunLinesPlot'
import { PostRunScatterPlot, type PlotPoint } from './PostRunScatterPlot'
import { btnPrimaryClass, inputInlineClass as inputClass } from '../ui/classes'

// PCA e PLS das curvas do estudo (pedido do usuário, 17/11/2026). Cada corrida
// é uma LINHA da matriz X, cada temperatura uma COLUNA. A tela mostra cada etapa: a matriz depois do
// pré-tratamento, a variância explicada, os scores (quem se parece com quem),
// os loadings × temperatura (por quê) e os outliers (T² × Q); na PLS, a
// escolha das variáveis latentes, previsto × esperado, o vetor b e o VIP.

const NORM_LABEL: Record<ChemNormalize, string> = {
  area: t('pela área (compara a forma)'),
  mass: t('pela massa (sinal por mg)'),
  max: t('pela altura máxima'),
  none: t('nenhuma (quantidade + forma)'),
}
const MIX_COLORS = ['#E69F00', '#CC79A7', '#7b61c9', '#8c8a2a', '#e34948', '#0f9fb5', '#56B4E9', '#000000']
const DAY_COLORS = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#7b61c9', '#8c8a2a', '#e34948', '#000000']
const f = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d))
const stem = (s: string) => s.replace(/\.[A-Za-z]00$/i, '')

function blend(hex: string, t: number): string {
  // do cinza-claro (fração 0) até a cor do material (fração 1)
  const a = [0xd9, 0xd9, 0xd9]
  const b = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

type ColorBy = 'grupo' | 'dia' | 'classe' | 'ciclo' | 'metodo' | 'amostra' | `fracao:${string}`

const CLASS_COLORS = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#000000', '#7b61c9', '#8c8a2a', '#e34948']
const NO_CLASS = '#b5b5b5'
const EMPTY_CLASSES: StudyClasses = { classes: [], assign: {} }
const classColor = (cls: StudyClasses, i: number) => cls.classes[i].color || CLASS_COLORS[i % CLASS_COLORS.length]

/** cor de cada corrida + a legenda, pelo critério escolhido */
function useColoring(runs: ChemRun[], by: ColorBy, cls: StudyClasses = EMPTY_CLASSES) {
  return useMemo(() => {
    if (by === 'classe') {
      const byId = new Map(cls.classes.map((c, i) => [c.id, { ...c, color: classColor(cls, i) }]))
      const col = (r: ChemRun) => byId.get(cls.assign[r.token] ?? '')?.color ?? NO_CLASS
      const count = (id: string) => runs.filter((r) => cls.assign[r.token] === id).length
      const none = runs.filter((r) => !byId.has(cls.assign[r.token] ?? '')).length
      return {
        color: col,
        legend: [...byId.values()]
          .map((c) => ({ label: `${c.name} (${count(c.id)})`, color: c.color }))
          .concat(none ? [{ label: t('sem classe ({n})', { n: none }), color: NO_CLASS }] : []),
      }
    }
    if (by === 'dia' || by === 'ciclo' || by === 'metodo' || by === 'amostra') {
      // amostra: as réplicas juntas, inclusive as de antes do Horun ("X1", "X2", "X3")
      const reps = by === 'amostra' ? replicateGroups(runs.map((r) => ({ sample: r.sample, method: r.method }))) : null
      const keyOf = (r: ChemRun) =>
        by === 'dia' ? r.day ?? t('sem data')
        : by === 'ciclo' ? r.cycle || t('sem ciclo')
        : by === 'amostra' ? sampleOf(r.sample, reps!)
        : r.method || t('sem método')
      const keys = [...new Set(runs.map(keyOf))].sort()
      const col = (r: ChemRun) => DAY_COLORS[keys.indexOf(keyOf(r)) % DAY_COLORS.length]
      return { color: col, legend: keys.map((d, i) => ({ label: d, color: DAY_COLORS[i % DAY_COLORS.length] })) }
    }
    if (by.startsWith('fracao:')) {
      const mat = by.slice(7)
      const base = materialColor(mat)
      const col = (r: ChemRun) => (r.composition ? blend(base, r.composition[mat] ?? 0) : '#9a9a9a')
      return {
        color: col,
        legend: [0, 0.5, 1].map((t) => ({ label: `${mat} ${t * 100} %`, color: blend(base, t) })).concat([{ label: t('sem composição'), color: '#9a9a9a' }]),
      }
    }
    const groups = [...new Set(runs.map((r) => r.group))]
    const mixGroups = groups.filter((g) => runs.find((r) => r.group === g)?.kind !== 'puro')
    const groupColor = (g: string) => {
      const r = runs.find((x) => x.group === g)
      if (r?.kind === 'puro' && r.composition) return materialColor(Object.keys(r.composition)[0])
      return MIX_COLORS[mixGroups.indexOf(g) % MIX_COLORS.length]
    }
    return { color: (r: ChemRun) => groupColor(r.group), legend: groups.map((g) => ({ label: g, color: groupColor(g) })) }
  }, [runs, by, cls])
}

// ------------------------------------------------------------------ classes

/** Classes do estudo (18/11/2026): carrega e guarda a cada mudança. */
function useStudyClasses(studyId: number) {
  const [cls, setCls] = useState<StudyClasses>(EMPTY_CLASSES)
  const [state, setState] = useState<'' | 'salvando' | 'salvo' | 'erro'>('')
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  useEffect(() => {
    let alive = true
    studyApi
      .classes(studyId)
      .then((c) => alive && setCls(c))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [studyId])
  function update(next: StudyClasses) {
    setCls(next)
    const mine = ++seq.current
    setState('salvando')
    studyApi
      .setClasses(studyId, next)
      .then(() => {
        if (mine === seq.current) {
          setState('salvo')
          setError(null)
        }
      })
      .catch((err) => {
        if (mine === seq.current) {
          setState('erro')
          setError(err instanceof ApiError ? err.message : t('não foi possível salvar as classes'))
        }
      })
  }
  return { cls, update, state, error }
}

const newClassId = () => `c${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`

function nextClass(cls: StudyClasses) {
  const used = new Set(cls.classes.map((c) => c.name))
  let n = cls.classes.length + 1
  while (used.has(String(n))) n += 1
  const color = CLASS_COLORS.find((c) => !cls.classes.some((x) => x.color === c)) ?? CLASS_COLORS[cls.classes.length % CLASS_COLORS.length]
  return { id: newClassId(), name: String(n), color }
}

/** Painel das classes + a seleção de corridas (18/11/2026: "bem interativa —
 * selecionar várias amostras de uma vez com Ctrl+clique ou Shift+clique para
 * aplicar uma classe"). A seleção é a mesma do gráfico de scores e da lista. */
function ClassesPanel({
  cls,
  update,
  selected,
  setSelected,
  runs,
  saveState,
  saveError,
  onOnly,
  onWithout,
}: {
  cls: StudyClasses
  update: (c: StudyClasses) => void
  selected: string[]
  setSelected: Dispatch<SetStateAction<string[]>>
  runs: ChemRun[]
  saveState: string
  saveError: string | null
  /** recalcular a PCA só com estas corridas / sem estas (18/11/2026) */
  onOnly?: (tokens: string[]) => void
  onWithout?: (tokens: string[]) => void
}) {
  const [showList, setShowList] = useState(false)
  const anchor = useRef<number | null>(null)
  const sel = new Set(selected)
  const count = (id: string) => runs.filter((r) => cls.assign[r.token] === id).length

  function apply(id: string | null) {
    if (!selected.length) return
    const assign = { ...cls.assign }
    for (const t of selected) {
      if (id) assign[t] = id
      else delete assign[t]
    }
    update({ ...cls, assign })
  }
  function addClass(withSelection: boolean) {
    const c = nextClass(cls)
    const assign = { ...cls.assign }
    if (withSelection) for (const t of selected) assign[t] = c.id
    update({ classes: [...cls.classes, c], assign })
  }
  function remove(id: string) {
    const assign = Object.fromEntries(Object.entries(cls.assign).filter(([, c]) => c !== id))
    update({ classes: cls.classes.filter((c) => c.id !== id), assign })
  }
  function patch(id: string, p: Partial<{ name: string; color: string }>) {
    update({ ...cls, classes: cls.classes.map((c) => (c.id === id ? { ...c, ...p } : c)) })
  }
  // lista: clique = só esta; Ctrl/⌘ = liga/desliga; Shift = intervalo desde a última clicada
  function rowClick(i: number, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
    const t = runs[i].token
    const ctrl = e.ctrlKey || e.metaKey
    if (e.shiftKey && anchor.current !== null) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)]
      const range = runs.slice(a, b + 1).map((r) => r.token)
      setSelected((cur) => (ctrl ? [...new Set([...cur, ...range])] : range))
      return
    }
    anchor.current = i
    setSelected((cur) => {
      const has = cur.includes(t)
      if (ctrl) return has ? cur.filter((x) => x !== t) : [...cur, t]
      return cur.length === 1 && has ? [] : [t]
    })
  }

  // atalhos: 1–9 põem a seleção na classe N, 0 tira da classe, Esc limpa
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Escape' && selected.length) {
        setSelected([])
        return
      }
      if (!selected.length || !/^[0-9]$/.test(e.key)) return
      const n = Number(e.key)
      if (n === 0) apply(null)
      else if (cls.classes[n - 1]) apply(cls.classes[n - 1].id)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="rounded-xl border p-3 text-xs border-[var(--color-border)]">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold">{t('Classes deste estudo')}</span>
        <span className="text-[11px] text-[var(--color-text-muted)]">
          {saveState === 'salvando' ? t('salvando…') : saveState === 'salvo' ? t('salvo no estudo') : ''}
          {saveError && <span className="text-[var(--color-danger,#c0392b)]">{saveError}</span>}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {cls.classes.map((c, i) => (
          <span key={c.id} className="flex items-center gap-1 rounded-full border py-0.5 pl-1 pr-1.5 border-[var(--color-border)]">
            <input
              type="color"
              value={classColor(cls, i)}
              onChange={(e) => patch(c.id, { color: e.target.value })}
              className="h-5 w-5 cursor-pointer rounded-full border-0 bg-transparent p-0"
              title={t('cor da classe')}
            />
            <span className="text-[10px] tabular-nums text-[var(--color-text-muted)]" title={t('tecla {n}', { n: i + 1 })}>
              {i < 9 ? `${i + 1}·` : ''}
            </span>
            <input
              className="w-20 bg-transparent text-xs font-medium outline-none"
              value={c.name}
              onChange={(e) => patch(c.id, { name: e.target.value })}
              aria-label={t('nome da classe')}
            />
            <button
              type="button"
              className="rounded-full px-1 tabular-nums text-[var(--color-text-muted)] hover:bg-[var(--color-surface)]"
              title={t('selecionar as corridas desta classe')}
              onClick={() => setSelected(runs.filter((r) => cls.assign[r.token] === c.id).map((r) => r.token))}
            >
              {count(c.id)}
            </button>
            <button
              type="button"
              className="px-0.5 text-[var(--color-text-muted)] hover:text-[var(--color-danger,#c0392b)]"
              onClick={() => remove(c.id)}
              aria-label={t('apagar a classe {nome}', { nome: c.name })}
              title={t('apagar a classe (as corridas dela ficam sem classe)')}
            >
              ✕
            </button>
          </span>
        ))}
        <button type="button" className="rounded-full border border-dashed px-2.5 py-1 hover:bg-[var(--color-surface)] border-[var(--color-border)]" onClick={() => addClass(false)}>
          {t('+ classe')}
        </button>
      </div>

      {/* barra de ação da seleção */}
      <div
        className="mt-2 flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5"
        style={{ background: selected.length ? 'var(--color-surface)' : 'transparent' }}
      >
        {selected.length === 0 ? (
          <span className="text-[11px] text-[var(--color-text-muted)]">
            {t('Selecione corridas no gráfico de scores ou na lista:')} <strong>{t('clique')}</strong> {t('= uma;')}{' '}
            <strong>{t('Ctrl+clique')}</strong> {t('= soma ou tira;')} <strong>{t('Shift+clique')}</strong>{' '}
            {t('= soma (na lista, um intervalo);')} <strong>{t('arraste um retângulo')}</strong>{' '}
            {t('no gráfico para pegar várias (com Shift ou Ctrl, soma à seleção).')}
          </span>
        ) : (
          <>
            <span className="font-semibold">
              {selected.length > 1 ? t('{n} selecionadas →', { n: selected.length }) : t('{n} selecionada →', { n: selected.length })}
            </span>
            {cls.classes.map((c, i) => (
              <button
                key={c.id}
                type="button"
                onClick={() => apply(c.id)}
                className="flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium hover:brightness-95 border-[var(--color-border)]"
                style={{ background: `${classColor(cls, i)}22` }}
                title={i < 9 ? t('tecla {n}', { n: i + 1 }) : undefined}
              >
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: classColor(cls, i) }} />
                {c.name}
              </button>
            ))}
            <button type="button" className="rounded-full border border-dashed px-2 py-0.5 border-[var(--color-border)]" onClick={() => addClass(true)}>
              {t('+ nova classe com elas')}
            </button>
            <button type="button" className="rounded-full px-2 py-0.5 text-[var(--color-text-muted)] hover:underline" onClick={() => apply(null)} title={t('tecla 0')}>
              {t('tirar da classe')}
            </button>
            {(onOnly || onWithout) && <span className="mx-1 h-4 w-px bg-[var(--color-border)]" aria-hidden />}
            {onOnly && (
              <button
                type="button"
                disabled={selected.length < 3}
                onClick={() => onOnly(selected)}
                className="rounded-full border px-2 py-0.5 font-medium hover:bg-[var(--color-bg)] disabled:opacity-45 border-[var(--color-primary)] text-[var(--color-primary)]"
                title={selected.length < 3 ? t('a PCA precisa de pelo menos 3 corridas') : t('recalcula a PCA usando só as corridas selecionadas')}
              >
                {t('PCA só com elas')}
              </button>
            )}
            {onWithout && (
              <button
                type="button"
                disabled={runs.length - selected.length < 3}
                onClick={() => onWithout(runs.filter((r) => !sel.has(r.token)).map((r) => r.token))}
                className="rounded-full border px-2 py-0.5 font-medium hover:bg-[var(--color-bg)] disabled:opacity-45 border-[var(--color-primary)] text-[var(--color-primary)]"
                title={t('recalcula a PCA sem as corridas selecionadas (ex.: um outlier) — veja se a estrutura muda')}
              >
                {t('PCA sem elas')}
              </button>
            )}
            <button type="button" className="ml-auto text-[var(--color-text-muted)] hover:underline" onClick={() => setSelected([])} title="Esc">
              {t('limpar seleção')}
            </button>
          </>
        )}
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--color-text-muted)]">
          {t('Atalhos com corridas selecionadas:')} <strong>1–9</strong> {t('põem na classe,')} <strong>0</strong> {t('tira,')}{' '}
          <strong>Esc</strong> {t('limpa. As classes ficam guardadas no estudo e não mudam a PCA — só a cor dos pontos.')}
        </span>
        <button type="button" className="text-[var(--color-primary)] hover:underline" onClick={() => setShowList((v) => !v)}>
          {showList ? t('esconder a lista de corridas') : t('mostrar a lista de corridas')}
        </button>
      </div>

      {showList && (
        <div className="mt-2 max-h-64 select-none overflow-auto rounded-lg border border-[var(--color-border)]">
          <table className="w-full text-left">
            <tbody>
              {runs.map((r, i) => {
                const ci = cls.classes.findIndex((c) => c.id === cls.assign[r.token])
                const on = sel.has(r.token)
                return (
                  <tr
                    key={r.token}
                    onClick={(e) => rowClick(i, e)}
                    className="cursor-pointer border-t border-[var(--color-border)] hover:bg-[var(--color-surface)]"
                    style={on ? { background: 'color-mix(in srgb, var(--color-primary) 14%, transparent)' } : undefined}
                  >
                    <td className="w-6 py-0.5 pl-2">
                      <input
                        type="checkbox"
                        checked={on}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => setSelected((cur) => (cur.includes(r.token) ? cur.filter((x) => x !== r.token) : [...cur, r.token]))}
                        aria-label={t('selecionar {nome}', { nome: stem(r.filename) })}
                      />
                    </td>
                    <td className="py-0.5 pr-2 font-mono">{stem(r.filename)}</td>
                    <td className="py-0.5 pr-2 text-[var(--color-text-muted)]">{r.group}</td>
                    <td className="py-0.5 pr-2">
                      {ci >= 0 ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: classColor(cls, ci) }} />
                          {cls.classes[ci].name}
                        </span>
                      ) : (
                        <span className="text-[var(--color-text-muted)]">{t('sem classe')}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Step({ n, title, children, note }: { n: number; title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="rounded-xl border p-3 border-[var(--color-border)]">
      <h5 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--color-primary)] text-[11px] text-white">{n}</span>
        {title}
      </h5>
      {children}
      {note && <p className="mt-1.5 text-[11px] leading-snug text-[var(--color-text-muted)]">{note}</p>}
    </section>
  )
}

// -------------------------------------------------------------- pré-tratamento

function PrepControls({
  value,
  onChange,
  autoNormLabel,
}: {
  value: ChemPrepIn
  onChange: (v: ChemPrepIn) => void
  /** texto da opção "automática" (só na PLS) */
  autoNormLabel?: string
}) {
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')))
  return (
    <div className="flex flex-wrap items-end gap-3 text-xs">
      <label className="flex flex-col gap-1 text-[var(--color-text-muted)]">
        {t('Normalização')}
        <select
          className={`${inputClass} w-56`}
          value={value.normalize ?? 'auto'}
          onChange={(e) => onChange({ ...value, normalize: e.target.value === 'auto' ? null : (e.target.value as ChemNormalize) })}
        >
          {autoNormLabel && <option value="auto">{autoNormLabel}</option>}
          {(Object.keys(NORM_LABEL) as ChemNormalize[]).map((k) => (
            <option key={k} value={k}>
              {NORM_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[var(--color-text-muted)]">
        {t('Derivada')}
        <select className={`${inputClass} w-36`} value={value.derivative ?? 0} onChange={(e) => onChange({ ...value, derivative: Number(e.target.value) })}>
          <option value={0}>{t('nenhuma')}</option>
          <option value={1}>{t('1ª (realça ombros)')}</option>
          <option value={2}>{t('2ª')}</option>
        </select>
      </label>
      <label className="flex items-center gap-1.5 pb-1.5 text-[var(--color-text-muted)]" title={t('desloca cada curva para o máximo cair na mesma temperatura (mediana)')}>
        <input type="checkbox" checked={!!value.align} onChange={(e) => onChange({ ...value, align: e.target.checked })} />
        {t('alinhar pelo máximo')}
      </label>
      <label className="flex flex-col gap-1 text-[var(--color-text-muted)]">
        {t('Faixa (°C, vazio = a comum a todas)')}
        <span className="flex items-center gap-1">
          <input className={`${inputClass} w-20`} placeholder={t('de')} value={value.t_min ?? ''} onChange={(e) => onChange({ ...value, t_min: num(e.target.value) })} />
          <input className={`${inputClass} w-20`} placeholder={t('até')} value={value.t_max ?? ''} onChange={(e) => onChange({ ...value, t_max: num(e.target.value) })} />
        </span>
      </label>
    </div>
  )
}

const DETECTORS: Record<string, string[]> = { pyro: ['FID', 'CO', 'CO2', 'SO2'], oxi: ['CO', 'CO2', 'SO2'] }

/** PCA multibloco (18/11/2026): quais detectores entram, o peso e o atraso de cada um. */
function DetectorControls({
  available,
  main,
  dets,
  setDets,
  weights,
  setWeights,
  delays,
  setDelays,
}: {
  available: string[]
  main: string
  dets: string[]
  setDets: (d: string[]) => void
  weights: Record<string, number>
  setWeights: (w: Record<string, number>) => void
  delays: Record<string, number>
  setDelays: (d: Record<string, number>) => void
}) {
  const toggle = (d: string) => {
    const on = dets.includes(d)
    const next = on ? dets.filter((x) => x !== d) : [...dets, d]
    if (next.length === 0) return
    // ordem fixa (o canal do estudo primeiro: a normalização e o alinhamento saem dele)
    setDets([main, ...available.filter((x) => x !== main)].filter((x) => next.includes(x)))
  }
  const num = (s: string, dflt: number) => {
    const v = Number(s.replace(',', '.'))
    return Number.isFinite(v) ? v : dflt
  }
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[var(--color-text-muted)]">{t('Detectores')}</span>
        {available.map((d) => (
          <label key={d} className="flex items-center gap-1 rounded-full border px-2 py-0.5 border-[var(--color-border)]" style={dets.includes(d) ? { borderColor: 'var(--color-primary)' } : undefined}>
            <input type="checkbox" checked={dets.includes(d)} onChange={() => toggle(d)} />
            {d}
          </label>
        ))}
        <span className="text-[11px] text-[var(--color-text-muted)]">
          {dets.length > 1 ? t('PCA multibloco: os detectores lado a lado na mesma matriz') : t('marque mais de um para a PCA multibloco')}
        </span>
      </div>
      {dets.length > 1 && (
        <div className="flex flex-wrap items-start gap-3">
          <table className="text-left">
            <thead className="text-[11px] text-[var(--color-text-muted)]">
              <tr>
                <th className="pr-3 font-normal">{t('detector')}</th>
                <th className="pr-3 font-normal">{t('peso')}</th>
                <th className="pr-3 font-normal">{t('atraso (s)')}</th>
              </tr>
            </thead>
            <tbody>
              {dets.map((d) => (
                <tr key={d}>
                  <td className="pr-3 font-medium">{d}</td>
                  <td className="pr-3">
                    <input className={`${inputClass} w-16 py-0.5`} value={weights[d] ?? 1} onChange={(e) => setWeights({ ...weights, [d]: num(e.target.value, 1) })} />
                  </td>
                  <td className="pr-3">
                    <input className={`${inputClass} w-16 py-0.5`} value={delays[d] ?? 0} onChange={(e) => setDelays({ ...delays, [d]: num(e.target.value, 0) })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="max-w-xl text-[11px] leading-snug text-[var(--color-text-muted)]">
            <strong>{t('Peso')}</strong>
            {t(': cada detector entra com a mesma importância (variância total 1 — escalonamento por bloco, Westerhuis, Kourti e MacGregor, 1998); peso 2 = o dobro; 0 = fora.')}{' '}
            <strong>{t('Atraso')}</strong>
            {t(': quanto o gás leva para chegar a esse detector, em segundos, do equipamento. Padrão 0: no padrão SMTA (17/07/2026) CO e CO2 não mostraram atraso em relação ao FID; o SO2 sai ~24 s depois, mas por química (o enxofre se solta depois), não pelo detector — corrigir apagaria essa diferença real.')}
          </p>
        </div>
      )}
    </div>
  )
}

function MatrixLine({ prep, n, blocks = [] }: { prep: ChemPrep; n: number; blocks?: string[] }) {
  const p = Math.round((prep.t_max - prep.t_min) / prep.step) + 1
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-[var(--color-surface)] px-3 py-2 text-xs">
      <span className="font-mono font-semibold">
        {blocks.length > 1
          ? t('X = {n} corridas × ({b} detectores × {p} temperaturas) = {n} × {bp}', { n, b: blocks.length, p, bp: blocks.length * p })
          : t('X = {n} corridas × {p} temperaturas', { n, p })}
      </span>
      {blocks.length > 1 && (
        <span className="text-[var(--color-text-muted)]">
          [{blocks.join(' | ')}] {t('lado a lado, cada detector escalonado para pesar igual (× o peso escolhido)')}
        </span>
      )}
      <span className="text-[var(--color-text-muted)]">
        {t('{a}–{b} °C, de {s} em {s} °C · normalização {norm}', { a: prep.t_min.toFixed(0), b: prep.t_max.toFixed(0), s: prep.step, norm: NORM_LABEL[prep.normalize] })}
        {prep.derivative === 1 ? t(' · 1ª derivada') : prep.derivative ? t(' · 2ª derivada') : ''}
        {prep.align ? t(' · alinhadas pelo máximo') : ''}{t(' · centrada na média')}
      </span>
    </div>
  )
}

function Explained({ explained, k }: { explained: number[]; k: number }) {
  let acc = 0
  return (
    <div className="flex flex-col gap-1">
      {explained.slice(0, Math.max(k, 6)).map((v, i) => {
        acc += v
        return (
          <div key={i} className="flex items-center gap-2 text-xs tabular-nums">
            <span className="w-10 font-medium">PC{i + 1}</span>
            <span className="relative h-3.5 flex-1 rounded bg-[var(--color-surface)]">
              <span className="absolute inset-y-0 left-0 rounded bg-[var(--color-primary)]" style={{ width: `${Math.max(0.5, v * 100)}%`, opacity: i < k ? 1 : 0.35 }} />
            </span>
            <span className="w-14 text-right">{(v * 100).toFixed(1)} %</span>
            <span className="w-20 text-right text-[var(--color-text-muted)]">{t('acum. {v} %', { v: (acc * 100).toFixed(1) })}</span>
          </div>
        )
      })}
    </div>
  )
}

function useRun<T, A extends unknown[] = []>(fn: (...args: A) => Promise<T>) {
  const [data, setData] = useState<T | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run(...args: A) {
    setBusy(true)
    setError(null)
    try {
      setData(await fn(...args))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Erro ao calcular'))
    } finally {
      setBusy(false)
    }
  }
  return { data, busy, error, run }
}

// ------------------------------------------------------------------------ PCA

export function PostRunStudyPCA({ studyId, totalRuns, channel = 'pyro:FID' }: { studyId: number; totalRuns: number; channel?: string }) {
  const [prep, setPrep] = useState<ChemPrepIn>({ normalize: 'area', derivative: 0, align: false })
  const [nComp, setNComp] = useState(4)
  const [curveName, mainCh] = channel.includes(':') ? channel.split(':', 2) : ['pyro', channel]
  const available = DETECTORS[curveName]?.includes(mainCh) ? DETECTORS[curveName] : [mainCh]
  const [dets, setDets] = useState<string[]>([mainCh])
  const [weights, setWeights] = useState<Record<string, number>>({})
  const [delays, setDelays] = useState<Record<string, number>>({})
  const [viewBlock, setViewBlock] = useState(0)
  // subconjunto das corridas (null = todas do estudo) — "PCA só com / sem as selecionadas"
  const [subset, setSubset] = useState<string[] | null>(null)
  const { data, busy, error, run } = useRun((tokens?: string[] | null) =>
    studyApi.pca(studyId, {
      ...prep,
      n_comp: nComp,
      tokens: tokens === undefined ? subset : tokens,
      blocks: dets.length > 1 ? dets : null,
      block_weights: weights,
      delays_s: delays,
    }),
  )
  function recompute(tokens: string[] | null) {
    setSubset(tokens)
    setSelected([])
    void run(tokens)
  }
  const [pcX, setPcX] = useState(0)
  const [pcY, setPcY] = useState(1)
  const [colorBy, setColorBy] = useState<ColorBy>('grupo')
  const [selected, setSelected] = useState<string[]>([])
  const [hover, setHover] = useState<string | null>(null)
  const runs = useMemo(() => data?.runs ?? [], [data])
  const classes = useStudyClasses(studyId)
  // já tem classes no estudo: começa colorindo por elas
  const autoClass = useRef(false)
  useEffect(() => {
    if (!autoClass.current && classes.cls.classes.length > 0) {
      autoClass.current = true
      setColorBy('classe')
    }
  }, [classes.cls.classes.length])
  function updateClasses(next: StudyClasses) {
    classes.update(next)
    if (next.classes.length) setColorBy('classe')
  }
  const { color, legend } = useColoring(runs, colorBy, classes.cls)
  const className = (t: string) => classes.cls.classes.find((c) => c.id === classes.cls.assign[t])?.name
  const k = data?.scores[0]?.length ?? 0
  const selSet = useMemo(() => new Set(selected), [selected])
  const picked = selected.length === 1 ? selected[0] : null
  // a curva em destaque: a do mouse; senão, as selecionadas
  const isFocus = (t: string) => (hover ? hover === t : selSet.has(t))
  const anyFocus = hover !== null || selected.length > 0
  // atualizações funcionais: cliques rápidos em sequência não se atropelam
  function pointClick(id: number, mods: { ctrl: boolean; shift: boolean }) {
    const t = runs[id].token
    setSelected((cur) => {
      const has = cur.includes(t)
      if (mods.ctrl) return has ? cur.filter((x) => x !== t) : [...cur, t]
      if (mods.shift) return has ? cur : [...cur, t]
      return cur.length === 1 && has ? [] : [t]
    })
  }
  function boxSelect(ids: number[], add: boolean) {
    const ts = ids.map((i) => runs[i].token)
    setSelected((cur) => (add ? [...new Set([...cur, ...ts])] : ts))
  }

  const K = data?.blocks.length || 1
  const P = data?.grid.length ?? 0
  const vb = Math.min(viewBlock, K - 1)
  const seg = (row: number[], b: number) => (K > 1 ? row.slice(b * P, (b + 1) * P) : row)
  const xSeries = useMemo<LineSeries[]>(() => {
    if (!data) return []
    const out: LineSeries[] = data.x.map((row, i) => ({
      key: data.runs[i].token,
      x: data.grid,
      y: seg(row, vb),
      color: color(data.runs[i]),
      width: anyFocus && isFocus(data.runs[i].token) ? 2.6 : 1.1,
      opacity: anyFocus && !isFocus(data.runs[i].token) ? 0.2 : 0.85,
      label: `${stem(data.runs[i].filename)} · ${data.runs[i].group}`,
    }))
    out.push({ key: '__mean', x: data.grid, y: seg(data.mean, vb), color: 'var(--color-text)', width: 2, dash: '6 4', label: t('média (o centro da nuvem)') })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, color, hover, selSet, vb])

  const scorePts = useMemo<PlotPoint[]>(() => {
    if (!data || k < 1) return []
    return data.runs.map((r, i) => ({
      x: data.scores[i][Math.min(pcX, k - 1)],
      y: k > 1 ? data.scores[i][Math.min(pcY, k - 1)] : 0,
      color: color(r),
      id: i,
      ring: selSet.has(r.token),
      tip: [
        stem(r.filename),
        r.group,
        `PC${pcX + 1} ${f(data.scores[i][pcX], 3)} · PC${pcY + 1} ${f(data.scores[i][pcY], 3)}`,
        r.day ?? '',
        className(r.token) ? t('classe {nome}', { nome: className(r.token) ?? '' }) : '',
      ].filter(Boolean),
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, k, pcX, pcY, color, selSet, classes.cls])

  // loadings de cada bloco (um gráfico por detector no multibloco)
  const loadSeriesOf = (b: number): LineSeries[] => {
    if (!data) return []
    const pcs = [...new Set([pcX, pcY])].filter((i) => i < k)
    const cols = ['var(--color-primary)', '#D55E00']
    return pcs.map((i, j) => ({ key: `pc${i}`, x: data.grid, y: seg(data.loadings[i], b), color: cols[j], width: 2, label: `loading PC${i + 1}` }))
  }
  const loadSeries = loadSeriesOf(0)
  // em que detector(es) a corrida foge do modelo (Q do bloco acima do limite dele)
  const qBlocksOver = (i: number) =>
    data && K > 1
      ? data.blocks.filter((_, b) => data.q_block_limit[b] != null && data.q_block[i][b] > (data.q_block_limit[b] as number)).map((bl) => bl.name)
      : []

  const outPts = useMemo<PlotPoint[]>(() => {
    if (!data) return []
    return data.runs.map((r, i) => ({
      x: data.t2[i],
      y: data.q[i],
      color: color(r),
      id: i,
      ring: selSet.has(r.token),
      tip: [stem(r.filename), r.group, `T² ${f(data.t2[i])} · Q ${f(data.q[i], 4)}`],
    }))
  }, [data, color, selSet])
  const flagged = data
    ? data.runs
        .map((r, i) => ({ r, t2: data.t2[i], q: data.q[i] }))
        .filter((o) => (data.t2_limit !== null && o.t2 > data.t2_limit) || (data.q_limit !== null && o.q > data.q_limit))
    : []
  const pickedIdx = data && picked ? data.runs.findIndex((r) => r.token === picked) : -1

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <PrepControls value={prep} onChange={setPrep} />
        {available.length > 1 && (
          <div className="w-full">
            <DetectorControls
              available={available}
              main={mainCh}
              dets={dets}
              setDets={setDets}
              weights={weights}
              setWeights={setWeights}
              delays={delays}
              setDelays={setDelays}
            />
          </div>
        )}
        <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
          {t('Componentes')}
          <select className={`${inputClass} w-20`} value={nComp} onChange={(e) => setNComp(Number(e.target.value))}>
            {[2, 3, 4, 5, 6].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={btnPrimaryClass} onClick={() => void run()} disabled={busy}>
          {busy ? t('Montando a matriz…') : t('Calcular a PCA')}
        </button>
      </div>
      {error && <p className="text-xs text-[var(--color-danger,#c0392b)]">{error}</p>}

      {data && (
        <>
          <MatrixLine prep={data.prep} n={data.runs.length} blocks={data.blocks.map((b) => b.name)} />
          {subset && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-xs border-[var(--color-primary)] bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)]">
              <span>
                {t('PCA com {n} de {total} corridas do estudo (escolhidas por você). Os eixos, a variância e os limites de T² e Q são deste conjunto.', { n: data.runs.length, total: totalRuns })}
              </span>
              <button type="button" className="ml-auto font-medium text-[var(--color-primary)] hover:underline" onClick={() => recompute(null)} disabled={busy}>
                {t('voltar a todas as corridas')}
              </button>
            </div>
          )}
          {data.errors.length > 0 && <p className="text-[11px] text-[var(--color-warning,#b26a00)]">{t('Atenção: {lista}', { lista: data.errors.join('; ') })}</p>}

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[var(--color-text-muted)]">{t('colorir por')}</span>
            <select className={`${inputClass} w-48`} value={colorBy} onChange={(e) => setColorBy(e.target.value as ColorBy)}>
              <option value="classe">{t('classe (definida por você)')}</option>
              <option value="grupo">{t('composição')}</option>
              <option value="dia">{t('dia da análise')}</option>
              <option value="amostra">{t('amostra (réplicas juntas)')}</option>
              <option value="ciclo">{t('ciclo')}</option>
              <option value="metodo">{t('método')}</option>
              {data.materials.map((m) => (
                <option key={m} value={`fracao:${m}`}>
                  {t('fração de {material}', { material: m })}
                </option>
              ))}
            </select>
          </div>

          <ClassesPanel
            cls={classes.cls}
            update={updateClasses}
            selected={selected}
            setSelected={setSelected}
            runs={runs}
            saveState={classes.state}
            saveError={classes.error}
            onOnly={(ts) => recompute(ts)}
            onWithout={(ts) => recompute(ts)}
          />

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <Step
              n={1}
              title={t('A matriz X — cada linha é uma corrida')}
              note={t('As curvas como entram na conta (depois do pré-tratamento). O tracejado é a média: a PCA estuda o quanto cada corrida se afasta dela. Passe o mouse para destacar uma corrida.')}
            >
              {K > 1 && (
                <div className="mb-1 flex flex-wrap gap-1 text-xs" role="tablist" aria-label={t('detector')}>
                  {data.blocks.map((b, i) => (
                    <button
                      key={b.name}
                      type="button"
                      role="tab"
                      aria-selected={vb === i}
                      onClick={() => setViewBlock(i)}
                      className="rounded-full border px-2 py-0.5 border-[var(--color-border)]"
                      style={vb === i ? { borderColor: 'var(--color-primary)', color: 'var(--color-primary)', fontWeight: 600 } : undefined}
                      title={b.empty ? t('sem variação entre as corridas — entrou com peso 0') : t('peso {w} · atraso {d} s', { w: b.weight, d: b.delay_s })}
                    >
                      {b.name}
                      {b.empty ? ` ${t('(vazio)')}` : ''}
                    </button>
                  ))}
                </div>
              )}
              <PostRunLinesPlot
                series={xSeries}
                xLabel={t('temperatura (°C)')}
                yLabel={data.prep.derivative ? t('derivada (relativa)') : t('sinal tratado (relativo)')}
                height={250}
                legend={legend}
                onHover={(key) => setHover(key && key !== '__mean' ? key : null)}
              />
            </Step>
            <Step
              n={2}
              title={t('Quanto cada componente explica')}
              note={t('Cada PC é um novo eixo; o PC1 aponta para onde as corridas mais diferem. Pare onde a barra fica pequena e o loading começa a parecer ruído.')}
            >
              <Explained explained={data.explained} k={k} />
            </Step>
            <Step
              n={3}
              title={t('Scores — quem se parece com quem')}
              note={t('Cada ponto é uma corrida. Perto = curvas parecidas. Réplicas devem ficar juntas; um gradiente ao longo de um eixo é uma propriedade que varia (ex.: a fração). Clique para selecionar (a curva fica em destaque); Ctrl+clique ou Shift+clique somam; arraste um retângulo para pegar várias.')}
            >
              <div className="mb-1 flex items-center gap-2 text-xs">
                {t('eixo x')}
                <select className={`${inputClass} w-20`} value={pcX} onChange={(e) => setPcX(Number(e.target.value))}>
                  {Array.from({ length: k }, (_, i) => <option key={i} value={i}>PC{i + 1}</option>)}
                </select>
                {t('eixo y')}
                <select className={`${inputClass} w-20`} value={pcY} onChange={(e) => setPcY(Number(e.target.value))}>
                  {Array.from({ length: k }, (_, i) => <option key={i} value={i}>PC{i + 1}</option>)}
                </select>
              </div>
              <PostRunScatterPlot
                points={scorePts}
                xLabel={`PC${pcX + 1} (${f((data.explained[pcX] ?? 0) * 100, 1)} %)`}
                yLabel={`PC${pcY + 1} (${f((data.explained[pcY] ?? 0) * 100, 1)} %)`}
                xFromData
                hLine={0}
                vLines={[{ x: 0, label: '' }]}
                height={280}
                legend={legend}
                onPointClick={pointClick}
                onBoxSelect={boxSelect}
              />
            </Step>
            <Step
              n={4}
              title={t('Loadings — o porquê, ao longo da temperatura')}
              note={t('O loading de um PC lido como curva: onde é positivo, as corridas com score alto nesse PC têm MAIS sinal (depois do pré-tratamento); onde é negativo, menos. Um lóbulo positivo num pico e negativo no outro = troca de um material pelo outro. Lóbulos nas laterais de um pico = alargamento.')}
            >
              {K > 1 ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {data.blocks.map((b, i) => (
                    <div key={b.name}>
                      <span className="text-xs font-medium">{b.name}</span>
                      <PostRunLinesPlot
                        series={[{ key: '__zero', x: [data.grid[0], data.grid[data.grid.length - 1]], y: [0, 0], color: 'var(--color-border)', width: 1 }, ...loadSeriesOf(i)]}
                        xLabel={t('temperatura (°C)')}
                        yLabel="loading"
                        height={170}
                        legend={i === 0 ? loadSeries.map((s) => ({ label: s.label ?? '', color: s.color })) : undefined}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <PostRunLinesPlot
                  series={[{ key: '__zero', x: [data.grid[0], data.grid[data.grid.length - 1]], y: [0, 0], color: 'var(--color-border)', width: 1 }, ...loadSeries]}
                  xLabel={t('temperatura (°C)')}
                  yLabel={t('peso (loading)')}
                  height={250}
                  legend={loadSeries.map((s) => ({ label: s.label ?? '', color: s.color }))}
                />
              )}
              {K > 1 && (
                <p className="mt-1 text-[11px] text-[var(--color-text-muted)]">
                  {t('Um gráfico por detector, mesma escala de peso: o detector em que o loading é grande é o que mais pesa naquele PC — ex.: PC1 grande no FID e no CO2 e quase zero no SO2 = a diferença entre as corridas está nos hidrocarbonetos e no CO2, não no enxofre.')}
                </p>
              )}
            </Step>
          </div>

          <Step
            n={5}
            title={t('Corridas fora do padrão — T² × Q')}
            note={
              <>
                <strong>T²</strong>{' '}
                {t('(Hotelling): a corrida está dentro do modelo, mas longe do centro — extrema, porém do mesmo tipo.')}{' '}
                <strong>Q</strong>{' '}
                {t('(resíduo): ela tem algo que os {k} PCs não descrevem — forma nova, contaminação, pico extra, problema na corrida. As linhas são os limites de 95 %. Investigue antes de excluir: pode ser exatamente o efeito químico interessante.', { k })}
              </>
            }
          >
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <PostRunScatterPlot
                points={outPts}
                xLabel={t('T² de Hotelling')}
                yLabel={t('Q (resíduo)')}
                xFromData
                yFromZero
                hLine={data.q_limit ?? undefined}
                vLines={data.t2_limit !== null ? [{ x: data.t2_limit, label: 'T² 95 %' }] : []}
                height={240}
                onPointClick={pointClick}
              />
              <div className="text-xs">
                {flagged.length === 0 ? (
                  <p className="text-[var(--color-text-muted)]">{t('Nenhuma corrida passou dos limites de 95 %.')}</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {flagged.map((o) => (
                      <li key={o.r.token}>
                        <button type="button" className="text-left hover:underline" onClick={() => setSelected([o.r.token])}>
                          <span className="font-mono">{stem(o.r.filename)}</span>{' '}
                          <span className="text-[var(--color-text-muted)]">
                            ({o.r.group}) —{' '}
                            {[
                              data.t2_limit !== null && o.t2 > data.t2_limit ? t('extrema (T²)') : '',
                              data.q_limit !== null && o.q > data.q_limit
                                ? qBlocksOver(data.runs.indexOf(o.r)).length
                                  ? t('forma diferente (Q) — no {detectores}', { detectores: qBlocksOver(data.runs.indexOf(o.r)).join(', ') })
                                  : t('forma diferente (Q)')
                                : '',
                            ]
                              .filter(Boolean)
                              .join(` ${t('e')} `)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {pickedIdx >= 0 && (
                  <p className="mt-2 rounded-lg bg-[var(--color-surface)] px-2 py-1.5 tabular-nums">
                    <span className="font-mono">{stem(runs[pickedIdx].filename)}</span> · {runs[pickedIdx].group}
                    <br />
                    {t('scores:')} {data.scores[pickedIdx].map((v, i) => `PC${i + 1} ${f(v, 3)}`).join(' · ')}
                    <br />
                    T² {f(data.t2[pickedIdx])} · Q {f(data.q[pickedIdx], 4)} · Tmax {f(runs[pickedIdx].tmax_c, 0)} °C
                    {runs[pickedIdx].shift_c ? ` ${t('(deslocada {v} °C)', { v: f(runs[pickedIdx].shift_c, 0) })}` : ''}
                    {K > 1 && (
                      <>
                        <br />
                        {t('Q por detector:')}{' '}
                        {data.blocks
                          .map((b, i) => {
                            const lim = data.q_block_limit[i]
                            const q = data.q_block[pickedIdx][i]
                            return `${b.name} ${f(q, 4)}${lim ? ` ${t('({v}× o limite)', { v: f(q / lim, 1) })}` : ''}`
                          })
                          .join(' · ')}
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
          </Step>
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------------ PLS

export function PostRunStudyPLS({ studyId }: { studyId: number }) {
  const [prep, setPrep] = useState<ChemPrepIn>({ normalize: null, derivative: 0, align: false })
  const [target, setTarget] = useState<PlsTarget>('mass')
  const [cv, setCv] = useState<PlsCv>('composicao')
  const [nLv, setNLv] = useState<number | null>(null)
  const { data, busy, error, run } = useRun(() => studyApi.pls(studyId, { ...prep, target, cv, n_lv: nLv }))
  const [matSel, setMatSel] = useState<string | null>(null)
  const runs = useMemo(() => data?.runs ?? [], [data])
  const { color, legend } = useColoring(runs, 'grupo')
  const mats = data?.materials ?? []
  const m = mats.find((x) => x.material === matSel) ?? mats[0] ?? null
  const unit = data?.unit ?? ''

  const lvSeries = useMemo<LineSeries[]>(() => {
    if (!m || m.error) return []
    const x = m.rmsec.map((_, i) => i + 1)
    return [
      { key: 'c', x, y: m.rmsec, color: 'var(--color-text-muted)', width: 1.6, dash: '4 3', label: t('RMSEC (treino — sempre cai)') },
      { key: 'cv', x, y: m.rmsecv, color: 'var(--color-primary)', width: 2.6, label: t('RMSECV (validação cruzada)') },
    ]
  }, [m])

  const predPts = useMemo<PlotPoint[]>(() => {
    if (!m || m.error) return []
    return m.preds.map((p, i) => {
      const r = runs.find((x) => x.token === p.token)!
      return {
        x: p.y,
        y: p.y_cv,
        color: color(r),
        id: i,
        tip: [stem(r.filename), r.group, t('esperado {e} · previsto {p} {u}', { e: f(p.y, 3), p: f(p.y_cv, 3), u: unit }), p.recovery_cv_pct !== null ? t('recuperação {v} %', { v: f(p.recovery_cv_pct, 1) }) : ''],
      }
    })
  }, [m, runs, color, unit])

  const bSeries = useMemo<LineSeries[]>(() => {
    if (!data || !m || m.error) return []
    return [
      { key: '__zero', x: [data.grid[0], data.grid[data.grid.length - 1]], y: [0, 0], color: 'var(--color-border)', width: 1 },
      { key: 'b', x: data.grid, y: m.b, color: materialColor(m.material, mats.map((x) => x.material)), width: 2, label: t('vetor de regressão b') },
    ]
  }, [data, m, mats])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <label className="flex flex-col gap-1 text-[var(--color-text-muted)]">
          {t('Prever')}
          <select className={`${inputClass} w-44`} value={target} onChange={(e) => setTarget(e.target.value as PlsTarget)}>
            <option value="mass">{t('massa de cada material (mg)')}</option>
            <option value="fraction">{t('fração de cada material (%)')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[var(--color-text-muted)]">
          {t('Validação cruzada')}
          <select className={`${inputClass} w-60`} value={cv} onChange={(e) => setCv(e.target.value as PlsCv)}>
            <option value="composicao">{t('deixa uma composição de fora (honesta)')}</option>
            <option value="corrida">{t('deixa uma corrida de fora (otimista)')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[var(--color-text-muted)]">
          {t('Variáveis latentes')}
          <select className={`${inputClass} w-28`} value={nLv ?? 'auto'} onChange={(e) => setNLv(e.target.value === 'auto' ? null : Number(e.target.value))}>
            <option value="auto">{t('automático')}</option>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <PrepControls value={prep} onChange={setPrep} autoNormLabel={t('automática (nenhuma p/ massa; área p/ fração)')} />
        <button type="button" className={btnPrimaryClass} onClick={() => void run()} disabled={busy}>
          {busy ? t('Ajustando os modelos…') : t('Calcular a PLS')}
        </button>
      </div>
      {error && <p className="text-xs text-[var(--color-danger,#c0392b)]">{error}</p>}

      {data && (
        <>
          <MatrixLine prep={data.prep} n={data.runs.length} />
          {(data.excluded.length > 0 || data.errors.length > 0) && (
            <p className="text-[11px] text-[var(--color-warning,#b26a00)]">
              {data.excluded.length > 0 && `${t('Sem composição completa (fora da PLS): {lista}.', { lista: data.excluded.map(stem).join(', ') })} `}
              {data.errors.length > 0 && t('Atenção: {lista}', { lista: data.errors.join('; ') })}
            </p>
          )}

          <div className="flex flex-wrap gap-2" role="tablist">
            {mats.map((x) => {
              const active = x.material === m?.material
              const c = materialColor(x.material, mats.map((y) => y.material))
              return (
                <button
                  key={x.material}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMatSel(x.material)}
                  className="flex flex-col rounded-xl border px-3 py-1.5 text-left text-xs border-[var(--color-border)]"
                  style={active ? { borderColor: c, boxShadow: `0 0 0 1.5px ${c}`, background: `${c}12` } : undefined}
                >
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} />
                    {x.material}
                  </span>
                  {x.error ? (
                    <span className="text-[var(--color-warning,#b26a00)]">{x.error}</span>
                  ) : (
                    <span className="tabular-nums text-[var(--color-text-muted)]">
                      {x.n_lv} LV · RMSECV {f(x.rmsecv[x.n_lv - 1], 3)} {unit} · Q² {f(x.q2, 3)}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {m && !m.error && (
            <>
              <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                {[
                  [t('variáveis latentes'), String(m.n_lv)],
                  ['RMSECV', `${f(m.rmsecv[m.n_lv - 1], 3)} ${unit}`],
                  [t('Q² (validação)'), f(m.q2, 3)],
                  [t('R² (calibração)'), f(m.r2_cal, 4)],
                  [t('recuperação nas misturas (validação)'), m.rmse_recovery_mix_pct !== null ? `RMSE ${f(m.rmse_recovery_mix_pct, 1)} %` : '—'],
                ].map(([a, b]) => (
                  <div key={a} className="rounded-xl border px-3 py-1.5 border-[var(--color-border)] bg-[var(--color-bg)]">
                    <div className="text-[11px] text-[var(--color-text-muted)]">{a}</div>
                    <div className="text-base font-semibold">{b}</div>
                  </div>
                ))}
              </div>
              {m.notes.length > 0 && <p className="text-[11px] text-[var(--color-warning,#b26a00)]">{m.notes.join('; ')}</p>}

              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                <Step
                  n={1}
                  title={t('Quantas variáveis latentes?')}
                  note={
                    <>
                      {t('O erro no treino (RMSEC) sempre cai com mais LVs — o modelo vai decorando. O que vale é o da validação cruzada (RMSECV):')}{' '}
                      {cv === 'composicao'
                        ? t('cada composição, com todas as réplicas, é prevista por um modelo feito sem ela.')
                        : t('cada corrida é prevista por um modelo feito sem ela — as réplicas dela continuam no treino, por isso é otimista.')}{' '}
                      {t('Automático = a menor quantidade com RMSECV até 5 % acima do mínimo.')}
                    </>
                  }
                >
                  <PostRunLinesPlot
                    series={lvSeries}
                    xLabel={t('número de variáveis latentes')}
                    yLabel={t('erro ({u})', { u: unit })}
                    height={230}
                    vLines={[{ x: m.n_lv, label: `${m.n_lv} LV` }]}
                    legend={lvSeries.map((s) => ({ label: s.label ?? '', color: s.color, dash: s.dash }))}
                  />
                </Step>
                <Step
                  n={2}
                  title={t('Previsto × esperado (validação cruzada)')}
                  note={t('Cada ponto é uma corrida prevista por um modelo que não a viu. Na diagonal = acerto. Lembre: a PLS não extrapola — uma composição nos extremos (ex.: o puro) prevista sem ela no treino costuma errar mais.')}
                >
                  <PostRunScatterPlot points={predPts} xLabel={t('esperado ({u})', { u: unit })} yLabel={t('previsto ({u})', { u: unit })} line={(x) => x} lineDash="5 4" height={260} legend={legend} />
                </Step>
                <Step
                  n={3}
                  title={t('Onde a PLS olha — vetor b e VIP')}
                  note={t('b: previsão = Σ (sinal em cada temperatura × b) + constante. Positivo onde mais sinal → mais deste material; negativo onde mais sinal → menos. VIP > 1 (eixo da direita) = temperatura importante. Se b tiver picos onde não há sinal químico, o modelo está aprendendo ruído.')}
                >
                  <PostRunLinesPlot
                    series={bSeries}
                    xLabel={t('temperatura (°C)')}
                    yLabel="b"
                    height={250}
                    y2={{ x: data.grid, y: m.vip, label: 'VIP', color: 'var(--color-text-muted)' }}
                    legend={[{ label: 'b', color: bSeries[1]?.color ?? '' }, { label: 'VIP', color: 'var(--color-text-muted)' }]}
                  />
                </Step>
                <Step n={4} title={t('Corrida a corrida')}>
                  <div className="max-h-[260px] overflow-auto">
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="sticky top-0 bg-[var(--color-bg)] text-[var(--color-text-muted)]">
                        <tr>
                          <th className="py-1 pr-2">{t('Corrida')}</th>
                          <th className="py-1 pr-2">{t('Composição')}</th>
                          <th className="py-1 pr-2">{t('Esperado')}</th>
                          <th className="py-1 pr-2">{t('Previsto')}</th>
                          <th className="py-1 pr-2">{t('Recuperação')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {m.preds.map((p) => {
                          const r = runs.find((x) => x.token === p.token)!
                          return (
                            <tr key={p.token} className="border-t border-[var(--color-border)]">
                              <td className="py-0.5 pr-2 font-mono">{stem(r.filename)}</td>
                              <td className="py-0.5 pr-2">{r.group}</td>
                              <td className="py-0.5 pr-2">{f(p.y, 3)}</td>
                              <td className="py-0.5 pr-2">{f(p.y_cv, 3)}</td>
                              <td className="py-0.5 pr-2">{p.recovery_cv_pct !== null ? `${f(p.recovery_cv_pct, 1)} %` : '—'}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </Step>
              </div>
              <p className="text-[11px] text-[var(--color-text-muted)]">
                {t('Recuperação = previsto (validação cruzada) ÷ esperado — o mesmo critério da deconvolução, para comparar. A PLS aprende a mistura como ela é (inclusive a interação entre os materiais), mas só vale dentro das composições da calibração: {n} grupos de validação neste estudo. Para um resultado publicável, confirme com corridas independentes, que não entraram em nenhum modelo.', { n: data.n_groups })}
              </p>
            </>
          )}
        </>
      )}
    </div>
  )
}
