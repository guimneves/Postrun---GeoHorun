# @horun/design-system

Identidade visual compartilhada de todos os módulos do Horun (ver `../Prompt_Horun_Core.md`, seção 2). Não é publicado no npm. O frontend do Core usa por caminho relativo (`file:../design-system`, mesmo repositório); **cada módulo leva uma cópia** em `frontend/vendor/horun-design-system/`, gerada por `../scripts/vendor_design_system.py` (o `create_horun_module.py` já faz isso). Motivo: o build Docker de um módulo só enxerga o próprio repositório — um caminho até a pasta do Core funciona na máquina de quem desenvolve e quebra no servidor. **Ao mudar algo aqui, aumente `version` no `package.json`** e rode o script em cada módulo (`--check` mostra quem ficou desatualizado).

## Conteúdo

- `src/tokens.css` — paleta de cores (3 temas: claro/dim/escuro) e reset básico. Módulo importa este arquivo **antes** de definir seus próprios tokens específicos (se precisar de algum).
- `src/ThemeProvider.tsx` / `useTheme` — contexto React do tema, com persistência **compartilhada entre módulos** (mesma chave de `localStorage`).
- `src/ThemeToggle.tsx` — botão pronto de troca de tema.
- `src/i18n.ts` / `LanguageToggle` — idioma da interface, PT ou EN (seção abaixo).
- `src/HorunFooter.tsx` — rodapé padrão (logo NQTR + créditos), mesmo em todo módulo.
- `src/assets/nqtr-logo.png` — logo oficial do laboratório, fonte única (não duplicar em cada módulo).

## Uso num módulo

```tsx
import '@horun/design-system/src/tokens.css'
import { ThemeProvider, ThemeToggle, HorunFooter } from '@horun/design-system'

function App() {
  return (
    <ThemeProvider>
      {/* ... */}
      <ThemeToggle />
      <HorunFooter moduleName="Horun · Meu Módulo" />
    </ThemeProvider>
  )
}
```

## Idioma (PT/EN)

O texto em português continua no código, dentro de `t()`; cada módulo tem um dicionário português → inglês.

```tsx
import { t, getLocale } from '@horun/design-system'

<button>{t('Salvar')}</button>
<p>{t('{n} amostras selecionadas', { n: selected.length })}</p>
value.toLocaleString(getLocale())   // 1,5 em PT · 1.5 em EN
```

- **Frase com negrito/código no meio:** `fillNodes(t('Ponha o código em {campo}.'), { campo: <code>enroll_code</code> })` — a frase fica numa chave só.
- **Dicionário:** `frontend/src/i18n/en.ts` (uma entrada por linha: `'Salvar': 'Save',`), registrado por `frontend/src/i18n/setup.ts`, que é o **primeiro import** do `main.tsx` (constantes que chamam `t()` no carregamento precisam do dicionário pronto). Os templates de módulo já vêm assim.
- **Escolha do idioma:** o `LanguageToggle` (🌐 PT/EN) grava em `localStorage['horun-lang']`, a mesma chave em todos os módulos (mesma origem pelo gateway do Core, como o tema), e recarrega a página. Sem escolha salva, segue o idioma do navegador (`pt*` → PT, o resto → EN).
- **Texto sem tradução** aparece em português; nada quebra. Para conferir: `python scripts/i18n_check.py <pasta frontend> --suspeitos` (no Core) lista o que falta no dicionário e textos em português ainda fora de `t()`.
- **Não traduzir:** valores comparados no código ou enviados ao backend, mensagens que vêm do servidor, o conteúdo de arquivos exportados e o texto do Manual.

## Por que não é um pacote npm publicado

Nesta fase (poucos módulos, um só desenvolvedor principal), referenciar por `file:` evita a complexidade/custo de manter um registro npm privado. Se o número de módulos/colaboradores crescer, publicar como pacote versionado (registro privado ou GitHub Packages) é o passo natural seguinte — sem mudar a API dos componentes.
