# SIGEDUCA - Baixar Históricos em HTML

Userscript para Tampermonkey criado por **[@davidraigo](https://github.com/davidraigo)** para salvar em lote os históricos escolares do **SIGEDUCA-MT** diretamente em arquivos HTML individuais (`CODIGO - NOME.html`).

Basta colar os códigos dos alunos e o script salva todas as páginas em HTML automaticamente — sem abrir popups, sem janelas de aviso e sem disparar a impressão. Depois, você pode abrir cada arquivo em qualquer navegador e imprimir ou salvar em PDF do jeito que preferir (ajustando escala, margens e orientação por aluno).

## Tela atendida
- **Histórico Escolar (Consulta/Impressão):** `hwmgedhistorico.aspx`

## Instalação rápida no Tampermonkey
1. Instale a extensão **Tampermonkey** no Firefox, Chrome ou Edge.
2. Clique diretamente no link de instalação abaixo (o Tampermonkey abrirá a tela de instalação automaticamente):
   - **[Instalar SIGEDUCA - Baixar Históricos em HTML](https://raw.githubusercontent.com/davidraigo/sigeduca-baixar-historicos-html/main/SIGEDUCA-Baixar-Historicos-HTML.user.js)**
3. *(Alternativa manual)* Abra o Tampermonkey → **Criar novo script...**, cole o conteúdo de [`SIGEDUCA-Baixar-Historicos-HTML.user.js`](./SIGEDUCA-Baixar-Historicos-HTML.user.js) e salve com `Ctrl + S`.

## Como usar no dia a dia
1. Abra a tela de **Histórico Escolar** (`hwmgedhistorico.aspx`) no SIGEDUCA.
2. No painel flutuante **Históricos HTML Puro v4.1** (canto inferior esquerdo), cole os códigos dos alunos (um por linha, vírgula ou espaço).
3. Selecione o **Tipo de ensino** (ex.: Ensino Fundamental, Ensino Médio) e a **Situação** do histórico.
4. *(Opcional)* Marque **Imprimir carimbos** e clique em **Configurar ▾** para colar os dados de **Diretor(a)** e **Secretário(a)** (salvos no navegador para não precisar digitar de novo).
5. Clique em **INICIAR DOWNLOADS**.
6. O sistema busca cada histórico direto no servidor (já embutindo o brasão e os textos verticais em 90° no arquivo único) e salva automaticamente cada arquivo como `CODIGO - NOME.html` na pasta **Downloads**.
7. Quando quiser gerar os PDFs, basta abrir os arquivos `.html` salvos no navegador e imprimir (`Ctrl + P` → **Salvar como PDF**) ajustando a página como preferir.

> **Dica:** na primeira vez que baixar vários arquivos seguidos, o navegador pode pedir permissão para **"Baixar vários arquivos"** — clique em **Permitir** para que os próximos sejam salvos automaticamente.

## Principais recursos
- **Sem popups nem diálogo de impressão:** consulta os históricos diretamente via `fetch()`, sem abrir `hwgedteladocumento.aspx`, sem abrir `hwgedpopupmsg.aspx` e sem disparar `window.print()`.
- **HTML puro em arquivo único:** extrai apenas o conteúdo do histórico (`#content`), remove formulários/scripts/tokens do GeneXus e embute o `Tema_GED.css`, o brasão e as imagens de texto vertical (`himagemtexto.aspx`) em base64 — sem gerar pasta `_files` e mantendo o layout fiel ao original.
- **Validação de segurança:** processa um aluno por vez e confere se o código dentro do histórico retornado (`Aluno: CODIGO - NOME`) corresponde ao código solicitado antes de salvar.
- **Carimbos opcionais no rodapé:** seção recolhível **Imprimir carimbos** para colar os dados de Diretor(a) e Secretário(a) uma única vez (salvos em `localStorage`), inseridos automaticamente nas linhas de assinatura do HTML.
- **Visual institucional clean e controles:** painel com identidade SEDUC-MT / SIGEDUCA, contador dinâmico de códigos, barra de progresso e botões **Pausar** e **Continuar** (mantendo a fila em `sessionStorage`).

## Licença
MIT
