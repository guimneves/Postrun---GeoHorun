import { motion } from 'framer-motion'
import { getLang, setLang, t } from './i18n'

/** Botão PT/EN: troca o idioma de todo o Horun (Core e módulos) e recarrega a página. */
export function LanguageToggle() {
  const lang = getLang()
  const next = lang === 'pt' ? 'en' : 'pt'

  return (
    <motion.button
      type="button"
      onClick={() => setLang(next)}
      whileTap={{ scale: 0.92 }}
      className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-semibold
                 border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]
                 hover:bg-[var(--color-bg-elevated)] transition-colors"
      title={lang === 'pt' ? 'Switch to English' : 'Mudar para português'}
      aria-label={t('Idioma')}
    >
      <span aria-hidden>🌐</span>
      <span>{lang === 'pt' ? 'PT' : 'EN'}</span>
    </motion.button>
  )
}
