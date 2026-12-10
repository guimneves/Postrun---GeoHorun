// Regra explícita ao lado dos campos que viram nome de análise (nome/código
// da biblioteca, "extra"): `. , / \ : ;` são proibidos — o RockSeven
// Supervisor rejeita. Em vermelho quando o valor digitado tem algum deles.
import { t, fillNodes } from '@horun/design-system'
import { FORBIDDEN_NAME_CHARS_TEXT, forbiddenChars } from '../lib/rockevalName'

export function RockEvalNameHint({ value }: { value: string | null | undefined }) {
  const found = forbiddenChars(value)
  if (found.length > 0) {
    return (
      <span role="alert" className="block text-xs font-normal text-[var(--color-danger)]">
        {fillNodes(t('Remova {found} — o RockSeven Supervisor não aceita {chars} no nome.'), {
          found: found.map((c) => `"${c}"`).join(' '),
          chars: <code>{FORBIDDEN_NAME_CHARS_TEXT}</code>,
        })}
      </span>
    )
  }
  return (
    <span className="block text-xs font-normal text-[var(--color-text-dim)]">
      {fillNodes(t('Sem {chars} (o RockSeven Supervisor não aceita).'), { chars: <code>{FORBIDDEN_NAME_CHARS_TEXT}</code> })}
    </span>
  )
}

/** Aviso pequeno para registros ANTIGOS que já têm esses caracteres (a
 * listagem continua normal; só alerta que o Supervisor vai rejeitar). */
export function RockEvalNameWarning({ value }: { value: string | null | undefined }) {
  const found = forbiddenChars(value)
  if (found.length === 0) return null
  return (
    <span
      className="ml-1 cursor-help text-xs"
      style={{ color: '#d97706' }}
      title={t('Tem {chars} — o RockSeven Supervisor rejeita esses caracteres. Edite o nome/código.', { chars: found.join(' ') })}
      aria-label={t('nome com caracteres que o RockSeven Supervisor rejeita')}
    >
      ⚠
    </span>
  )
}
