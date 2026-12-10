// Idioma da interface (PT/EN), compartilhado por todos os módulos.
//
// Como funciona:
// - O texto em português continua no código, como sempre; só passa a ir
//   dentro de t(): `t('Salvar')`, `t('{n} amostras', { n })`.
// - Cada módulo tem um dicionário `src/i18n/en.ts` (português → inglês) e o
//   registra em `src/i18n/setup.ts`, importado em PRIMEIRO lugar no
//   main.tsx (assim as constantes que chamam t() no carregamento já acham o
//   dicionário).
// - Frase sem tradução aparece em português (nunca some nem quebra a tela).
//   `python scripts/i18n_check.py <frontend>` (no Horun Core) lista as que
//   faltam.
// - Trocar de idioma recarrega a página: t() pode então ser uma função comum
//   (vale em constantes, utilitários e componentes, sem hook).
// - Chave ÚNICA no localStorage, sem prefixo de módulo — tudo roda sob a
//   mesma origem pelo gateway do Core, então trocar no Core vale nos módulos
//   (mesma ideia do tema). Sem escolha salva, segue o idioma do navegador.

export type Lang = 'pt' | 'en'

const STORAGE_KEY = 'horun-lang'

function readLang(): Lang {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'pt' || stored === 'en') return stored
  } catch {
    /* localStorage bloqueado: cai no idioma do navegador */
  }
  const nav = (typeof navigator !== 'undefined' && navigator.language) || 'pt'
  return nav.toLowerCase().startsWith('pt') ? 'pt' : 'en'
}

const current: Lang = typeof window !== 'undefined' ? readLang() : 'pt'
if (typeof document !== 'undefined') document.documentElement.lang = current === 'pt' ? 'pt-BR' : 'en'

// Textos do próprio design-system (tema, idioma, rodapé); cada módulo junta os seus.
const dictionary: Record<string, string> = {
  Claro: 'Light',
  'Semi-escuro': 'Dim',
  Escuro: 'Dark',
  'Tema: {mode} (clique para trocar)': 'Theme: {mode} (click to change)',
  'Alternar tema': 'Toggle theme',
  Idioma: 'Language',
  'um projeto': 'a project by',
}

export function getLang(): Lang {
  return current
}

/** Locale para datas e números: 'pt-BR' (vírgula decimal) ou 'en-US' (ponto). */
export function getLocale(): 'pt-BR' | 'en-US' {
  return current === 'pt' ? 'pt-BR' : 'en-US'
}

export function setLang(lang: Lang): void {
  if (lang === current) return
  try {
    window.localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    /* sem localStorage, não há como lembrar a escolha */
  }
  window.location.reload()
}

/** Junta traduções ao dicionário (português → inglês). Chamar antes de qualquer t(). */
export function registerTranslations(entries: Record<string, string>): void {
  Object.assign(dictionary, entries)
}

function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole))
}

/**
 * Traduz um texto em português. `{nome}` no texto é trocado por `vars.nome`
 * (nos dois idiomas): `t('{n} amostras selecionadas', { n: 3 })`.
 */
export function t(pt: string, vars?: Record<string, string | number>): string {
  const text = current === 'en' ? (dictionary[pt] ?? pt) : pt
  return fill(text, vars)
}
