// Registra o dicionário PT→EN antes de qualquer tela carregar. Importado em
// PRIMEIRO lugar no main.tsx: constantes de outros arquivos chamam t() já no
// carregamento e precisam achar o dicionário pronto.
import { registerTranslations } from '@horun/design-system'
import { en } from './en'
import { enParte2 } from './en.parte2'

registerTranslations(en)
registerTranslations(enParte2)
