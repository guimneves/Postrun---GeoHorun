import { useCallback, useEffect, useMemo, useState } from 'react'
import { t } from '@horun/design-system'
import { ApiError } from '../api/client'
import {
  METHOD_LABEL,
  postrunApi,
  type AnalysisSummary,
  type DeconvMethod,
  type DeconvReference,
  type WorkflowCurveResult,
  type WorkflowItem,
  type WorkflowReferencesResult,
  type WorkflowStatus,
} from '../api/postrun'
import { PostRunReferencesTab } from './PostRunReferencesTab'
import { PostRunReportTab } from './PostRunReportTab'
import { PostRunCompositionEdit } from './PostRunCompositionEdit'
import { inputInlineClass as inputClass, btnPrimaryClass, cardClass } from '../ui/classes'

// Aba Deconvolução do PostRun (pedido do usuário, 17/10/2026): molde,
// referência, deconvolução, curvas e recuperação num lugar só, em 4
// passos — cada um um botão, sobre as análises abertas (com a região de
// cada uma, definida na aba Análises, e a composição dela). Gaussiana e
// molde ficam salvos lado a lado: trocar o método não apaga o outro.

// rótulo de cada passo na mensagem de erro (o valor em português é comparado em `busy`)
const STEP_LABEL: Record<string, string> = { referências: t('referências'), ajuste: t('ajuste'), curvas: t('curvas') }

function short(name: string): string {
  return name.replace(/\.[A-Za-z]00$/i, '')
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean | null; children: React.ReactNode }) {
  return (
    <section className={cardClass}>
      <h2 className="mb-2 flex flex-wrap items-center gap-2 font-semibold">
        <span
          className="inline-flex h-6 w-6 items-center justify-center rounded-full text-xs"
          style={{
            background: done ? 'var(--color-status-ready, #1baf7a)' : 'var(--color-surface)',
            color: done ? '#fff' : 'var(--color-text-muted)',
          }}
        >
          {done ? '✓' : n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  )
}

function ItemsTable({ items, names }: { items: WorkflowItem[]; names: Record<string, string> }) {
  if (!items.length) return null
  const bad = items.filter((i) => !i.ok)
  return (
    <div className="mt-2 text-xs">
      <p className="mb-1 text-[var(--color-text-muted)]">
        {bad.length
          ? t('{ok} de {n} ajustada(s) e salva(s) · {bad} com problema.', { ok: items.length - bad.length, n: items.length, bad: bad.length })
          : t('{ok} de {n} ajustada(s) e salva(s).', { ok: items.length - bad.length, n: items.length })}
      </p>
      <div className="max-h-64 overflow-auto">
        <table className="w-full text-left">
          <thead className="text-[var(--color-text-muted)]">
            <tr>
              <th className="py-1 pr-3">{t('Análise')}</th>
              <th className="py-1 pr-3">R²</th>
              <th className="py-1">{t('Avisos / erro')}</th>
            </tr>
          </thead>
          <tbody>
            {[...bad, ...items.filter((i) => i.ok)].map((i) => (
              <tr key={i.token} className="border-t border-[var(--color-border)]">
                <td className="py-1 pr-3 font-mono">{names[i.token] ?? i.token}</td>
                <td className="py-1 pr-3 tabular-nums">{i.r2 != null ? i.r2.toFixed(4) : '—'}</td>
                <td className="py-1" style={{ color: i.ok ? '#b26a00' : 'var(--color-danger)' }}>
                  {i.ok ? i.warnings.join(' · ') : i.error}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function PostRunDeconvTab({
  openTokens,
  references,
  onReferencesChanged,
  analysesByToken,
  onAnalysesUpdated,
  onSavedChanged,
  onGoToAnalyses,
}: {
  openTokens: string[]
  references: DeconvReference[]
  onReferencesChanged: () => void
  analysesByToken: Record<string, AnalysisSummary>
  onAnalysesUpdated: (items: AnalysisSummary[]) => void
  /** deconvoluções salvas mudaram (para a aba Análises reler) */
  onSavedChanged: () => void
  onGoToAnalyses: () => void
}) {
  const [status, setStatus] = useState<WorkflowStatus | null>(null)
  // para quais análises o status foi lido — a lista nunca mostra o de antes
  const [statusKey, setStatusKey] = useState('')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [method, setMethod] = useState<DeconvMethod>('molde')
  // limites de partida (no PP_PS 50-50 o PP alarga ~30 % e desloca ~−12 °C no molde)
  const [tolC, setTolC] = useState(25)
  const [tolW, setTolW] = useState(40)
  const [model, setModel] = useState('linear')
  const [weighting, setWeighting] = useState('1/x2')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refResult, setRefResult] = useState<WorkflowReferencesResult | null>(null)
  const [fitResult, setFitResult] = useState<Partial<Record<DeconvMethod, WorkflowItem[]>>>({})
  const [curveResult, setCurveResult] = useState<Partial<Record<DeconvMethod, WorkflowCurveResult[]>>>({})
  const [refreshKey, setRefreshKey] = useState(0)
  const [curvesVersion, setCurvesVersion] = useState(0)
  const [showRuns, setShowRuns] = useState(false)

  const load = useCallback(() => {
    if (openTokens.length === 0) {
      setStatus(null)
      return
    }
    setLoading(true)
    setLoadError(null)
    const key = openTokens.join('\n')
    postrunApi
      .workflowStatus(openTokens)
      .then((s) => {
        setStatus(s)
        setStatusKey(key)
      })
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : t('Erro ao ler as análises abertas')))
      .finally(() => setLoading(false))
  }, [openTokens])
  useEffect(load, [load])

  const current = statusKey === openTokens.join('\n')
  const runs = current ? (status?.runs ?? []) : []
  const failed = runs.filter((r) => r.error)
  const names = useMemo(() => Object.fromEntries(runs.map((r) => [r.token, short(r.filename)])), [runs])
  const pure = runs.filter((r) => r.kind === 'pure')
  const mixtures = runs.filter((r) => r.kind === 'mixture')
  const noRatio = runs.filter((r) => r.kind === 'no_ratio')
  const unknown = runs.filter((r) => r.kind === 'unknown' && !r.error)
  const noRegion = runs.filter((r) => !r.has_region)
  const pureByMat = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of pure) m.set(r.material ?? '?', (m.get(r.material ?? '?') ?? 0) + 1)
    return m
  }, [pure])
  const cycles = new Set(runs.map((r) => r.cycle_key).filter(Boolean))

  // o que já está feito, por passo
  // materiais que as análises abertas precisam (componentes das misturas e
  // puros), por ciclo — sem puros abertos, valem as referências e curvas já
  // salvas (o passo 1 e o 3 só CRIAM, a partir dos puros abertos)
  const needed = useMemo(() => {
    const out: { material: string; cycle_key: string; cycle_label: string }[] = []
    for (const r of runs)
      for (const mat of r.components ?? Object.keys(r.composition ?? {}))
        if (r.cycle_key && !out.some((n) => n.material === mat && n.cycle_key === r.cycle_key))
          out.push({ material: mat, cycle_key: r.cycle_key, cycle_label: r.cycle_label })
    return out.sort((a, b) => a.material.localeCompare(b.material))
  }, [runs])
  const refOf = (n: { material: string; cycle_key: string }) =>
    (status?.references ?? []).find((f) => f.name === n.material && f.cycle_key === n.cycle_key && f.has_template)
  const curveOf = (n: { material: string; cycle_key: string }) =>
    (status?.curves ?? []).find((c) => c.component === n.material && c.method === method && c.cycle_key === n.cycle_key)
  const refsDone =
    pure.length > 0
      ? pure.every((r) => (status?.references ?? []).some((f) => f.name === r.material && f.cycle_key === r.cycle_key && f.has_template))
      : needed.length > 0 && needed.every((n) => refOf(n))
  const withComp = runs.filter((r) => r.kind !== 'unknown' && r.has_region)
  const fittedN = withComp.filter((r) => r.saved[method]).length
  const curvesDone =
    pure.length > 0
      ? Array.from(pureByMat.keys()).every((mat) =>
          (status?.curves ?? []).some((c) => c.component === mat && c.method === method && cycles.has(c.cycle_key)),
        )
      : needed.length > 0 && needed.every((n) => curveOf(n))

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Erro em: {etapa}', { etapa: STEP_LABEL[label] ?? label }))
    } finally {
      setBusy(null)
      load()
    }
  }

  const stepRefs = () =>
    run('referências', async () => {
      const res = await postrunApi.workflowReferences(openTokens)
      setRefResult(res)
      setRefreshKey((k) => k + 1)
      onReferencesChanged()
      onSavedChanged()
    })
  const stepFit = () =>
    run('ajuste', async () => {
      const res = await postrunApi.workflowFit(openTokens, method, tolC, tolW)
      setFitResult((p) => ({ ...p, [method]: res }))
      onSavedChanged()
    })
  const stepCurves = () =>
    run('curvas', async () => {
      const res = await postrunApi.workflowCurves(openTokens, method, model, weighting)
      setCurveResult((p) => ({ ...p, [method]: res }))
      setCurvesVersion((v) => v + 1)
    })

  if (openTokens.length === 0)
    return (
      <div className={`${cardClass} text-sm text-[var(--color-text-muted)]`}>
        {t('Abra na aba')} <strong>{t('Análises')}</strong>{' '}
        {t('as corridas que entram (os puros de cada material e as misturas), com a região (janela) de cada uma salva. Depois volte aqui.')}{' '}
        <button type="button" className="text-[var(--color-primary)] hover:underline" onClick={onGoToAnalyses}>
          {t('ir para Análises →')}
        </button>
      </div>
    )

  return (
    <div className="flex flex-col gap-4">
      {/* as análises abertas */}
      <section className={cardClass}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            {t('Análises abertas ({n})', { n: openTokens.length })}
            {!current && (
              <span className="ml-2 text-xs font-normal text-[var(--color-text-muted)]">
                {loading ? t('lendo as {n} análises…', { n: openTokens.length }) : loadError ? '' : t('aguardando a leitura…')}
              </span>
            )}
          </h2>
          <span className="flex gap-3 text-xs">
            <button type="button" className="text-[var(--color-primary)] hover:underline" onClick={() => setShowRuns((v) => !v)}>
              {showRuns ? t('esconder a lista') : t('ver a lista')}
            </button>
            <button type="button" className="text-[var(--color-primary)] hover:underline" onClick={load} disabled={loading}>
              {loading ? t('lendo…') : t('atualizar')}
            </button>
          </span>
        </div>
        {loadError && (
          <p className="mt-2 text-xs text-[var(--color-danger)]">
            {t('Não foi possível ler as análises abertas: {erro}', { erro: loadError })}{' '}
            <button type="button" className="underline" onClick={load}>
              {t('tentar de novo')}
            </button>
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {Array.from(pureByMat.entries()).map(([m, n]) => (
            <span key={m} className="rounded-full border px-2 py-0.5 border-[var(--color-border)]">
              {t('puro')} <strong>{m}</strong> · {n}
            </span>
          ))}
          <span className="rounded-full border px-2 py-0.5 border-[var(--color-border)]">{t('misturas · {n}', { n: mixtures.length })}</span>
          {noRatio.length > 0 && (
            <button
              type="button"
              className="rounded-full border px-2 py-0.5 text-[#b26a00] border-[#b26a00]"
              title={t('sabe-se o que tem, não a proporção: os picos são separados e a massa de cada um sai da curva, sem recuperação')}
              onClick={() => setShowRuns(true)}
            >
              {t('misturas sem proporção · {n}', { n: noRatio.length })}
            </button>
          )}
          {failed.length > 0 && (
            <span className="rounded-full border px-2 py-0.5" style={{ borderColor: 'var(--color-danger)', color: 'var(--color-danger)' }}
              title={failed.map((r) => `${short(r.filename)}: ${r.error}`).join('\n')}>
              {t('com erro de leitura · {n} (veja a lista)', { n: failed.length })}
            </span>
          )}
          {unknown.length > 0 && (
            <button
              type="button"
              className="rounded-full border border-dashed px-2 py-0.5 border-[var(--color-border)] text-[var(--color-text-muted)]"
              title={t('nenhum material conhecido no nome: ficam fora das referências, ajustes e curvas. Se alguma for de um material, clique na composição dela na lista e informe.')}
              onClick={() => setShowRuns(true)}
            >
              {t('sem composição · {n} — ficam de fora (brancos, rochas…); para incluir, clique na composição', { n: unknown.length })}
            </button>
          )}
          {noRegion.length > 0 && (
            <span className="rounded-full border px-2 py-0.5" style={{ borderColor: 'var(--color-danger)', color: 'var(--color-danger)' }}>
              {t('sem região salva · {n}', { n: noRegion.length })}{' '}
              <button type="button" className="underline" onClick={onGoToAnalyses}>
                {t('definir')}
              </button>
            </span>
          )}
          {cycles.size > 1 && (
            <span className="rounded-full border px-2 py-0.5 text-[#b26a00] border-[#b26a00]">
              {t('{n} ciclos diferentes — referências e curvas valem por ciclo', { n: cycles.size })}
            </span>
          )}
        </div>
        <details className="mt-2 text-xs text-[var(--color-text-muted)]">
          <summary className="cursor-pointer">{t('Como o Horun lê a composição (e como corrigir)')}</summary>
          <div className="mt-1 flex flex-col gap-1 pl-3">
            <p>
              {t('A composição de cada corrida diz')} <strong>{t('quais materiais procurar')}</strong> {t('e')}{' '}
              <strong>{t('quanto se esperava')}</strong>{' '}
              {t('de cada um. Ela vem do nome do arquivo — ou do que você informar, que sempre vale mais.')}
            </p>
            <ul className="list-disc pl-4">
              <li>
                <strong>{t('Com a proporção no nome')}</strong> — <code>PEAD_PP_PS_50-25-25_1</code>:{' '}
                {t('PEAD 50 %, PP 25 %, PS 25 %. Os nomes antes dos números são os componentes, quaisquer que sejam.')}
              </li>
              <li>
                <strong>{t('Sem a proporção')}</strong> — <code>PP_PS_1</code> {t('ou')} <code>PP+PS_1</code>:{' '}
                {t('PP e PS, proporção não informada. Os picos são separados e a massa de cada um sai da curva, mas a recuperação precisa da proporção.')}
              </li>
              <li>
                <strong>{t('Puro')}</strong> — <code>PS_1</code>, <code>PEAD_040_2</code>{' '}
                {t('(040 = 4,0 mg nominais). Só vale um nome que seja um')} <strong>{t('material conhecido')}</strong>
                {t(': os polímeros comuns (PE, PEAD, PEBD, PP, PS, PET, PVC, PA, PC, PMMA, PLA, ABS…) e todo material que o laboratório já informou. Pedaços que não são material ("rep", "A") são ignorados.')}
              </li>
              <li>
                <strong>{t('Não identificada')}</strong> —{' '}
                {t('nenhum material conhecido no nome (rocha, padrão, branco…). Para usar aqui, clique em')}{' '}
                <em>{t('composição?')}</em> {t('e informe.')}
              </li>
            </ul>
            <p>
              {t('Para informar ou corrigir: clique na composição da corrida (aqui na lista ou na aba Análises) e escreva')}{' '}
              <code>PS</code> {t('(puro),')} <code>PP 50, PS 50</code> {t('(com a proporção) ou')} <code>PP, PS</code>{' '}
              {t('(sem a proporção).')}{' '}
              {t('Um material novo informado uma vez passa a ser reconhecido no nome das próximas corridas.')}
            </p>
          </div>
        </details>
        {showRuns && (
          <div className="mt-2 max-h-72 overflow-auto text-xs">
            <table className="w-full text-left">
              <thead className="text-[var(--color-text-muted)]">
                <tr>
                  <th className="py-1 pr-3">{t('Análise')}</th>
                  <th className="py-1 pr-3">{t('Composição')}</th>
                  <th className="py-1 pr-3">{t('Massa')}</th>
                  <th className="py-1 pr-3">{t('Região')}</th>
                  <th className="py-1 pr-3">{t('Gaussiana (R²)')}</th>
                  <th className="py-1">{t('Molde (R²)')}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.token} className="border-t border-[var(--color-border)]">
                    <td className="py-1 pr-3 font-mono">{short(r.filename)}</td>
                    <td className="py-1 pr-3">
                      {r.error ? (
                        <span className="text-[var(--color-danger)]">{r.error}</span>
                      ) : (
                        <PostRunCompositionEdit
                          token={r.token}
                          summary={analysesByToken[r.token] ?? { ...r, composition_source: '' }}
                          onSaved={(items) => {
                            onAnalysesUpdated(items)
                            load()
                          }}
                        />
                      )}
                    </td>
                    <td className="py-1 pr-3 tabular-nums">{r.mass_mg ? `${r.mass_mg.toFixed(3)} mg` : '—'}</td>
                    <td className="py-1 pr-3">{r.has_region ? '✓' : <span className="text-[var(--color-danger)]">✗</span>}</td>
                    <td className="py-1 pr-3 tabular-nums">{r.saved.gauss ? r.saved.gauss.r2.toFixed(4) : '—'}</td>
                    <td className="py-1 tabular-nums">{r.saved.molde ? r.saved.molde.r2.toFixed(4) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {error && <p className="mt-2 text-xs text-[var(--color-danger)]">{error}</p>}
      </section>

      {/* passo 1 */}
      <Step n={1} title={t('Referências dos materiais puros (gaussiana e molde)')} done={refsDone}>
        <p className="mb-2 text-xs text-[var(--color-text-muted)]">
          {t('A referência de cada material é criada — ou refeita, se já existir — com as corridas puras dele. Ela guarda')}{' '}
          <strong>{t('duas descrições do mesmo pico')}</strong>
          {t(', feitas juntas e das mesmas corridas; misturas não entram aqui.')}
        </p>
        <div className="mb-2 grid grid-cols-1 gap-2 text-xs md:grid-cols-2">
          <div className="rounded-lg border p-2 border-[var(--color-border)]">
            <strong>{t('Gaussiana de referência')}</strong> —{' '}
            {t('cada corrida pura é ajustada com 1 gaussiana assimétrica; a referência guarda o centro (°C) e as larguras (esquerda e direita) médios. É o que o método')}{' '}
            <strong>{t('Gaussiana guiada')}</strong> {t('usa.')}
          </div>
          <div className="rounded-lg border p-2 border-[var(--color-border)]">
            <strong>{t('Molde')}</strong> —{' '}
            {t('o sinal real de cada corrida pura, dividido pela própria área e alinhado pelo máximo; o molde é a média. Tem a forma verdadeira do pico (caudas incluídas). É o que o método')}{' '}
            <strong>{t('Molde')}</strong> {t('usa.')}
          </div>
        </div>
        <button type="button" className={btnPrimaryClass} onClick={() => void stepRefs()} disabled={!!busy || pure.length === 0}>
          {busy === 'referências' ? t('criando…') : t('Criar / refazer referências ({n} corrida(s) pura(s))', { n: pure.length })}
        </button>
        {pure.length === 0 && runs.length > 0 && (
          <div className="mt-2 text-xs text-[var(--color-text-muted)]">
            {t('Nenhuma corrida pura aberta — este passo só')} <strong>{t('cria')}</strong>{' '}
            {t('referências a partir dos puros. As já salvas continuam valendo para as misturas abertas:')}
            <ul className="mt-1 list-none">
              {needed.map((n) => (
                <li key={`${n.material}|${n.cycle_key}`} style={{ color: refOf(n) ? undefined : 'var(--color-danger)' }}>
                  {refOf(n) ? '✓' : '✗'} <strong>{n.material}</strong>
                  {cycles.size > 1 ? ` (${n.cycle_label})` : ''} —{' '}
                  {refOf(n) ? t('referência com molde salva') : t('sem referência neste ciclo: abra os puros dele e crie aqui')}
                </li>
              ))}
            </ul>
          </div>
        )}
        {refResult && (
          <div className="mt-2 text-xs">
            {refResult.references.map((r) => (
              <p key={`${r.material}${r.cycle_label}`} style={{ color: r.ok ? undefined : 'var(--color-danger)' }}>
                {r.ok ? '✓' : '✗'} <strong>{r.material}</strong> — {r.ok
                  ? `${r.updated ? t('refeita com {n} corrida(s)', { n: r.reference?.n_runs ?? '' }) : t('criada com {n} corrida(s)', { n: r.reference?.n_runs ?? '' })}${r.n_excluded ? ` ${t('({n} tirada(s) por você continuam fora)', { n: r.n_excluded })}` : ''}`
                  : r.error}
              </p>
            ))}
            <ItemsTable items={refResult.items.filter((i) => !i.ok)} names={names} />
          </div>
        )}
        <details className="mt-3" open={refsDone}>
          <summary className="cursor-pointer text-sm text-[var(--color-text-muted)]">
            {t('Ver a gaussiana e o molde de cada referência, a dilatação natural, as curvas de calibração e tirar corridas')}
          </summary>
          <div className="mt-3">
            <PostRunReferencesTab
              references={references}
              channel="pyro:FID"
              openTokens={openTokens}
              savedMaterials={{}}
              unsavedMaterials={{}}
              onReferencesChanged={() => {
                onReferencesChanged()
                load()
              }}
              analysesByToken={analysesByToken}
              onAnalysesUpdated={onAnalysesUpdated}
              embedded
              refreshKey={refreshKey}
            />
          </div>
        </details>
      </Step>

      {/* método */}
      <section className={cardClass}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">{t('Método')}</h2>
          <div className="flex gap-1 rounded-full border p-0.5 text-sm border-[var(--color-border)]" role="tablist" aria-label={t('método')}>
            {(['molde', 'gauss'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={method === m}
                onClick={() => {
                  setMethod(m)
                  setTolC(m === 'molde' ? 25 : 20)
                  setTolW(m === 'molde' ? 40 : 30)
                }}
                className="rounded-full px-3 py-0.5"
                style={{
                  backgroundColor: method === m ? 'var(--color-primary)' : 'transparent',
                  color: method === m ? 'var(--color-primary-contrast)' : 'var(--color-text-muted)',
                }}
              >
                {m === 'molde' ? t('Molde (recomendado)') : t('Gaussiana guiada')}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1 text-xs text-[var(--color-text-muted)]">
            {t('centro ± °C')}
            <input type="number" min={0} className={`${inputClass} w-16`} value={tolC} onChange={(e) => setTolC(Number(e.target.value) || 0)} />
          </label>
          <label className="flex items-center gap-1 text-xs text-[var(--color-text-muted)]">
            {method === 'molde' ? t('dilatação ± %') : t('largura ± %')}
            <input type="number" min={0} className={`${inputClass} w-16`} value={tolW} onChange={(e) => setTolW(Number(e.target.value) || 0)} />
          </label>
        </div>
        <p className="mt-2 text-xs text-[var(--color-text-muted)]">
          <strong>{method === 'molde' ? t('Usa da referência: o molde.') : t('Usa da referência: a gaussiana de referência.')}</strong>{' '}
          {method === 'molde'
            ? t('Cada material entra com o seu molde (a forma real do puro); o ajuste acha a área e, dentro dos limites, um pequeno deslocamento e a dilatação. A "dilatação natural" dos moldes (passo 1) mostra quanto os puros variam entre si; numa mistura o pico pode alargar mais (interação) — se aparecer "no limite da tolerância", aumente o limite e ajuste de novo.')
            : t('Cada material entra como uma gaussiana assimétrica com centro e larguras presos perto dos da gaussiana de referência (dentro dos limites); os puros, com 1 gaussiana livre.')}{' '}
          {t('Os passos 2 a 4 usam este método; o outro continua salvo — dá para comparar trocando aqui.')}
        </p>
      </section>

      {/* passo 2 */}
      <Step n={2} title={t('Ajustar puros e misturas — {metodo}', { metodo: METHOD_LABEL[method] })} done={withComp.length > 0 && fittedN === withComp.length}>
        <p className="mb-2 text-xs text-[var(--color-text-muted)]">
          {t('Ajusta e salva todas as análises abertas com composição e região: as misturas com as referências de todos os componentes; os puros também (a curva de calibração precisa da área medida do mesmo jeito).')}{' '}
          {method === 'molde'
            ? t('{f}/{n} já têm ajuste por molde salvo.', { f: fittedN, n: withComp.length })
            : t('{f}/{n} já têm ajuste por gaussiana salvo.', { f: fittedN, n: withComp.length })}
        </p>
        <button type="button" className={btnPrimaryClass} onClick={() => void stepFit()} disabled={!!busy || withComp.length === 0}>
          {busy === 'ajuste' ? t('ajustando…') : t('Ajustar e salvar ({n})', { n: withComp.length })}
        </button>
        <ItemsTable items={fitResult[method] ?? []} names={names} />
        <p className="mt-2 text-xs text-[var(--color-text-muted)]">
          {t('Para ver a curva e os resíduos de uma corrida, ou ajustar uma à mão: aba Análises → 2 · Deconvolução.')}
        </p>
      </Step>

      {/* passo 3 */}
      <Step n={3} title={t('Curvas de calibração — {metodo}', { metodo: METHOD_LABEL[method] })} done={curvesDone}>
        <p className="mb-2 text-xs text-[var(--color-text-muted)]">
          {t('Uma curva por material: massa do componente × área do pico, com as corridas puras dele (ajuste do passo 2). Criada ou atualizada com o nome "material · método (automática)"; dá para refinar (tirar pontos, mudar o modelo) na aba Curvas.')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-[var(--color-text-muted)]">
            {t('modelo')}
            <select className={inputClass} value={model} onChange={(e) => setModel(e.target.value)}>
              <option value="linear">{t('reta (a + b·m)')}</option>
              <option value="origin">{t('reta pela origem')}</option>
              <option value="quadratic">{t('quadrática')}</option>
            </select>
          </label>
          <label className="flex items-center gap-1 text-xs text-[var(--color-text-muted)]">
            {t('peso')}
            <select className={inputClass} value={weighting} onChange={(e) => setWeighting(e.target.value)}>
              <option value="1/x2">{t('1/m² (recomendado)')}</option>
              <option value="1/x">1/m</option>
              <option value="none">{t('nenhum')}</option>
            </select>
          </label>
          <button type="button" className={btnPrimaryClass} onClick={() => void stepCurves()} disabled={!!busy || pure.length === 0}>
            {busy === 'curvas' ? t('criando…') : t('Criar / atualizar curvas')}
          </button>
        </div>
        {(curveResult[method] ?? []).length > 0 && (
          <div className="mt-2 text-xs">
            {(curveResult[method] ?? []).map((c) => (
              <p key={`${c.material}${c.cycle_label}`} style={{ color: c.ok ? undefined : 'var(--color-danger)' }}>
                {c.ok ? '✓' : '✗'} <strong>{c.material}</strong> —{' '}
                {c.ok && c.curve
                  ? c.updated
                    ? t('atualizada: {eq} · R² {r2} · {n} ponto(s)', { eq: c.curve.equation, r2: c.curve.r2?.toFixed(4) ?? '—', n: c.curve.n_points })
                    : t('criada: {eq} · R² {r2} · {n} ponto(s)', { eq: c.curve.equation, r2: c.curve.r2?.toFixed(4) ?? '—', n: c.curve.n_points })
                  : c.error}
              </p>
            ))}
          </div>
        )}
        {pure.length === 0 && runs.length > 0 && (
          <div className="mt-2 text-xs text-[var(--color-text-muted)]">
            {t('Nenhuma corrida pura aberta — este passo só')} <strong>{t('cria')}</strong>{' '}
            {t('curvas a partir dos puros (por isso o botão fica desligado). Para quantificar as misturas abertas não precisa: o passo 4 usa as curvas já salvas.')}
            <ul className="mt-1 list-none">
              {needed.map((n) => {
                const c = curveOf(n)
                return (
                  <li key={`${n.material}|${n.cycle_key}`} style={{ color: c ? undefined : 'var(--color-danger)' }}>
                    {c ? '✓' : '✗'} <strong>{n.material}</strong>
                    {cycles.size > 1 ? ` (${n.cycle_label})` : ''} —{' '}
                    {c
                      ? t('{nome} (R² {r2}) será usada', { nome: c.name, r2: c.r2?.toFixed(4) ?? '—' })
                      : method === 'molde'
                        ? t('sem curva por molde neste ciclo: abra os puros de {material} e crie aqui', { material: n.material })
                        : t('sem curva por gaussiana neste ciclo: abra os puros de {material} e crie aqui', { material: n.material })}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {pure.length > 0 && !(curveResult[method] ?? []).length && (status?.curves ?? []).some((c) => c.method === method && cycles.has(c.cycle_key)) && (
          <div className="mt-2 text-xs text-[var(--color-text-muted)]">
            {method === 'molde' ? t('Curvas por molde existentes:') : t('Curvas por gaussiana existentes:')}{' '}
            {(status?.curves ?? [])
              .filter((c) => c.method === method && cycles.has(c.cycle_key))
              .map((c) => `${c.name} (R² ${c.r2?.toFixed(4) ?? '—'})`)
              .join(' · ')}
          </div>
        )}
      </Step>

      {/* passo 4 */}
      <Step n={4} title={t('Recuperação — {metodo}', { metodo: METHOD_LABEL[method] })} done={null}>
        <PostRunReportTab tokens={openTokens} method={method} embedded curvesVersion={curvesVersion} />
      </Step>
    </div>
  )
}
