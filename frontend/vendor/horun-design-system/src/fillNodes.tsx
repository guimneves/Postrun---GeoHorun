import { Fragment, type ReactNode } from 'react'

/**
 * Troca os `{nome}` de um texto JÁ traduzido por elementos React (negrito,
 * código, link…), para a frase inteira ficar numa chave só do dicionário e a
 * ordem das palavras poder mudar no inglês:
 *
 *   fillNodes(t('Ponha o código em {campo}.'), { campo: <code>enroll_code</code> })
 *
 * Chame o t() SEM `vars` (os `{nome}` precisam chegar intactos aqui).
 */
export function fillNodes(text: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return text.split(/\{(\w+)\}/).map((part, i) =>
    i % 2 === 1 ? <Fragment key={i}>{part in nodes ? nodes[part] : `{${part}}`}</Fragment> : part,
  )
}
