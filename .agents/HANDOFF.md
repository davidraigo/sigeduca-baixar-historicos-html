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
  5. **Redesign do painel (identidade SEDUC-MT / SIGEDUCA):**
     - Painel flutuante estilizado com base no portal oficial da SEDUC-MT (`https://www3.seduc.mt.gov.br/`) e na interface GER do SIGEDUCA: cabeçalho em gradiente azul-marinho (`#000444` → `#1d357f` → `#000444`) com faixa inferior `#0071bb`, ícone SVG, corpo em `#f4f5f7`, campos brancos com borda `#bec9cf` e foco `#0071bb`, fonte `'Calibri', 'Segoe UI', Arial, sans-serif` e CSS isolado com prefixo `.sige-ht-`.
     - Adicionados contador dinâmico de códigos (`0 itens`, `1 item`, `N itens`) e barra de progresso automática na caixa de status.
     - Layout simplificado e clean: botão **INICIAR DOWNLOADS** centralizado, apenas **Pausar** e **Continuar** lado a lado, e remoção do checkbox de embutir imagens (agora fixo como `true`), além dos botões **Retomar fila** e **Limpar**.
  6. **v4.2.0 → v4.2.1 — Carimbos de Diretor(a) e Secretário(a) opcionais e ajuste de título:**
     - Adicionada barra compacta e recolhível **Imprimir carimbos** (checkbox + botão **Configurar ▾** / **Editar ▾**) com gaveta expansível para colar os dados de **Diretor(a)** e **Secretário(a)** e botão **Salvar e recolher**.
     - Dados e estado do checkbox ficam salvos em `localStorage` (`sige_carimbos_html_v1`), sem nenhum dado pessoal fixo no código-fonte.
     - Inserção feita no clone de `#content` em `gerarHtmlPuro()` via `aplicarCarimbos()`, seguindo a lógica do `Carimbador GED-3.65.user.js` (substituindo apenas os `<span>` mais internos com `Diretor(a)` / `Secretário(a)`, com fallback para `Diretor(a) Escolar` / `Secretário(a) Escolar`).
     - `v4.2.1`: título do painel alterado de **Históricos HTML Puro** para **Download de Históricos**.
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
- **Carimbos no cliente (`localStorage`):** `sige_carimbos_html_v1` guarda `{ ativo, diretor, secretario }` localmente no navegador para evitar poluição visual e não expor nomes/matrículas/portarias no repositório público.
- **Embutir imagens sempre ativo (`embutirImagens = true`):** com a simplificação do painel (remoção do checkbox), o script sempre embute brasão e textos verticais em arquivo único.
- **Identidade visual isolada (`.sige-ht-*`):** estilos injetados em `<style id="sige-ht-styles">` sem resets globais, garantindo que nada interfira no layout original do SIGEDUCA.
- **Cabeçalho:** padronizado com `@author @davidraigo`, `@license MIT`, `@downloadURL` e `@updateURL` apontando para o repositório público `davidraigo/sigeduca-baixar-historicos-html`.

## Próximos passos
- Testar a `v4.1.0` também com turmas de Ensino Médio e outras modalidades/situações do histórico.

## Como rodar/testar
- **Validação de sintaxe:**
  ```powershell
  node --check "SIGEDUCA-Baixar-Historicos-HTML.user.js"
  ```
- **Uso no navegador:** instalar o `.user.js` no Tampermonkey (Firefox, Chrome ou Edge), desativar versões anteriores do script, abrir `hwmgedhistorico.aspx` no SIGEDUCA-MT, colar os códigos e clicar em **Iniciar Downloads**.
