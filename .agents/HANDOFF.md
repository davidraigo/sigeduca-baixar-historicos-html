# Handoff — SIGEDUCA Baixar Históricos em HTML

## O que foi feito
- Criado e evoluído o userscript Tampermonkey `SIGEDUCA-Baixar-Historicos-HTML.user.js` (`v4.1.0`) para baixar em lote os históricos escolares do **SIGEDUCA-MT** em arquivos HTML individuais (`CODIGO - NOME.html`), permitindo impressão/exportação em PDF posterior com ajuste livre de página.
- Evolução das versões até a `v4.1.0`:
  1. **v1 → v2:** substituição da pausa manual de impressão/cópia e opção de ZIP por download individual imediato (`CODIGO - NOME.html`) com painel enxuto.
  2. **v3:** extração apenas do conteúdo `<div id="content">` (removendo `gxgral.js`, `GXState`, `<form>`, `<div id="POPUP">` e `<script>window.print()</script>`).
  3. **v4.0:** abandono completo de cliques em `BUTTONCONSULTAR`/`BUTTONIMPRIMIR`, `iframe` oculto e override de `window.open` (que no Firefox ainda abriam popups reais e diálogo de impressão), passando a buscar o histórico direto no servidor via `fetch()`.
  4. **v4.1.0:** correção de fidelidade visual após análise no DevTools:
     - Detecção do MIME real pelos *magic bytes* para embutir imagens de texto vertical (`himagemtexto.aspx?Arial,8,2,1`, etc.), que o ASP.NET/GeneXus envia com `Content-Type: text/html`.
     - Inclusão do `Tema_GED.css` embutido, `<body class="Form">`, `table { text-align: left; }` e preservação do *Quirks Mode* (sem `<!DOCTYPE html>`) para manter bordas e alinhamento à esquerda das disciplinas fiéis ao original.
- Padronizados cabeçalho `==UserScript==`, `README.md`, `.gitignore` e `.agents/HANDOFF.md` seguindo o modelo de `davidraigo/sigeduca-autosave-cadastro`.

## Arquivos principais
- `SIGEDUCA-Baixar-Historicos-HTML.user.js` — Userscript completo e autossuficiente (sem dependências externas).
- `README.md` — Documentação de instalação rápida (com link direto raw do GitHub) e guia de uso.
- `.gitignore` — Proteção contra rastreamento de segredos, dependências e arquivos temporários.
- `.agents/HANDOFF.md` — Este documento de contexto para continuidade em outro computador.

## Decisões técnicas
- **Fluxo de captura direto via `fetch()`:** `GET /ged/HWGedValidacaoHistorico.aspx?{modo},{CODIGO},{TIPO_ENSINO},{SITUACAO},HWMGedHistorico` (tentando modo `2` e fallback `3`) seguido de `GET /ged/hwgedteladocumento.aspx?0,36` (ou URL extraída da resposta 1). Como `DOMParser` não executa scripts, nenhum popup (`hwgedteladocumento.aspx`, `hwgedpopupmsg.aspx`) ou `window.print()` é disparado.
- **Execução estritamente sequencial:** a sessão ASP.NET do servidor armazena o documento corrente; chamadas paralelas misturariam alunos. O código retornado em `Aluno: CODIGO - NOME` dentro de `#content` é validado antes de salvar.
- **Imagens `himagemtexto.aspx` via magic bytes e sem cache global:** o servidor retorna bytes binários de imagem com `Content-Type: text/html`, portanto o script detecta `PNG`/`JPEG`/`GIF`/`BMP`/`WEBP` manualmente e reconstrói `Blob` com o MIME real. Como os parâmetros numéricos (`Arial,8,2,1`) são índices da sessão do aluno atual, `himagemtexto` nunca entra no `imageCache` global (usa apenas cache temporário por documento); apenas `BRASAO.jpg` e `Tema_GED.css` são cacheados globalmente.
- **Preservação do *Quirks Mode*:** ausência intencional de `<!DOCTYPE html>` na saída HTML, igual ao `hwgedteladocumento.aspx` original, evitando que `text-align: center` da célula externa centralize os nomes das disciplinas.
- **Compatibilidade com Firefox para downloads em sequência:** `URL.revokeObjectURL(url)` aguarda `60000 ms` e há pausa de `350 ms` entre cada aluno.
- **Cabeçalho:** padronizado com `@author @davidraigo`, `@license MIT`, `@downloadURL` e `@updateURL` apontando para o repositório público `davidraigo/sigeduca-baixar-historicos-html`.

## Próximos passos
- Criar o repositório público `davidraigo/sigeduca-baixar-historicos-html` no GitHub e publicar o commit inicial da branch `main`.
- Testar a `v4.1.0` também com turmas de Ensino Médio e outras modalidades/situações do histórico.

## Como rodar/testar
- **Validação de sintaxe:**
  ```powershell
  node --check "SIGEDUCA-Baixar-Historicos-HTML.user.js"
  ```
- **Uso no navegador:** instalar o `.user.js` no Tampermonkey (Firefox, Chrome ou Edge), desativar versões anteriores do script, abrir `hwmgedhistorico.aspx` no SIGEDUCA-MT, colar os códigos e clicar em **Iniciar Downloads**.
