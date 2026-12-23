// ==UserScript==
// @name         SIGEDUCA - Baixar Históricos em HTML
// @namespace    https://github.com/davidraigo/sigeduca-baixar-historicos-html
// @version      4.1.0
// @description  Baixa em lote o HTML puro dos históricos escolares no SIGEDUCA-MT (com imagens e estilos embutidos, sem abrir impressão) para posterior impressão em PDF.
// @author       @davidraigo
// @homepageURL  https://github.com/davidraigo/sigeduca-baixar-historicos-html
// @supportURL   https://github.com/davidraigo/sigeduca-baixar-historicos-html/issues
// @downloadURL  https://raw.githubusercontent.com/davidraigo/sigeduca-baixar-historicos-html/main/SIGEDUCA-Baixar-Historicos-HTML.user.js
// @updateURL    https://raw.githubusercontent.com/davidraigo/sigeduca-baixar-historicos-html/main/SIGEDUCA-Baixar-Historicos-HTML.user.js
// @license      MIT
// @match        https://sigeduca.seduc.mt.gov.br/ged/hwmgedhistorico.aspx*
// @match        http://sigeduca.seduc.mt.gov.br/ged/hwmgedhistorico.aspx*
// @match        https://*.sigeduca.seduc.mt.gov.br/ged/hwmgedhistorico.aspx*
// @match        http://*.sigeduca.seduc.mt.gov.br/ged/hwmgedhistorico.aspx*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=gov.br
// @grant        none
// @run-at       document-end
// ==/UserScript==

/*
 * Projeto: SIGEDUCA - Baixar Históricos em HTML
 * Repositório: https://github.com/davidraigo/sigeduca-baixar-historicos-html
 * Autor: @davidraigo
 * Licença: MIT
 *
 * Funcionalidades:
 * - Consulta e baixa em lote o HTML puro (#content) do histórico escolar direto do servidor via fetch
 * - Não abre popups, não dispara diálogo de impressão e não abre janelas de aviso
 * - Embute Tema_GED.css e imagens (brasão e textos verticais em 90° de himagemtexto.aspx) em arquivo único
 * - Valida o código do aluno no documento e salva cada arquivo automaticamente como "CODIGO - NOME.html"
 */

(function () {
    "use strict";

    const STORAGE_KEY = "sige_fila_historicos_html_v4";

    let paused = false;
    let cancelled = false;
    let executando = false;
    let lista = [];
    let index = 0;
    let painelAberto = true;
    let resultados = { ok: 0, erro: [] };

    // Cache em memória apenas para recursos estáticos (brasão, Tema_GED.css).
    // himagemtexto.aspx usa índices numéricos ligados à sessão do aluno atual e NÃO entra no cache global.
    const imageCache = new Map();
    const cssCache = new Map();

    function salvarEstado() {
        try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ lista, index }));
        } catch (_) {}
    }

    function carregarEstado() {
        try {
            const raw = sessionStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const data = JSON.parse(raw);
            if (Array.isArray(data.lista) && typeof data.index === "number") {
                lista = data.lista;
                index = data.index;
            }
        } catch (_) {}
    }

    function esperar(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function resolverUrl(url, base) {
        if (!url) return "";
        try {
            return new URL(url, base || window.location.href).href;
        } catch (_) {
            return String(url);
        }
    }

    function sanitizarNomeArquivo(texto) {
        return String(texto || "")
            .replace(/[\\/:*?"<>|]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function escaparHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    // Decodifica resposta respeitando UTF-8 / ISO-8859-1 para nunca quebrar acentos
    async function fetchHtml(url) {
        const resp = await fetch(url, {
            credentials: "same-origin",
            redirect: "follow",
            cache: "no-store"
        });

        if (!resp.ok) {
            throw new Error(`HTTP ${resp.status} ao acessar ${url}`);
        }

        const buffer = await resp.arrayBuffer();
        const ct = (resp.headers.get("content-type") || "").toLowerCase();
        let charset = "utf-8";
        const mHeader = ct.match(/charset\s*=\s*([^\s;]+)/i);
        if (mHeader) {
            charset = mHeader[1].replace(/["']/g, "").trim();
        } else {
            // Verifica <meta charset> nos primeiros bytes
            const headAscii = new TextDecoder("iso-8859-1").decode(buffer.slice(0, 1500));
            const mMeta = headAscii.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i);
            if (mMeta) charset = mMeta[1].toLowerCase();
        }

        let html;
        try {
            html = new TextDecoder(charset).decode(buffer);
        } catch (_) {
            html = new TextDecoder("utf-8").decode(buffer);
        }

        const doc = new DOMParser().parseFromString(html, "text/html");
        return { html, doc, url: resp.url || url };
    }

    // Extrai "CODIGO - NOME" diretamente da célula "Aluno:" dentro do #content
    function extrairAlunoDoDocumento(contentEl) {
        if (!contentEl) return null;

        const tds = contentEl.querySelectorAll("td");
        for (const td of tds) {
            const txt = (td.textContent || "").replace(/\s+/g, " ").trim();
            const m = txt.match(/^Aluno:\s*(\d+)\s*-\s*(.+)$/i);
            if (m) {
                return { codigo: m[1].trim(), nome: m[2].trim() };
            }
        }

        const full = (contentEl.textContent || "").replace(/\s+/g, " ");
        const m2 = full.match(/Aluno:\s*(\d+)\s*-\s*([^\n]+?)(?:\s*Nº\s*Reg\.|\s*Data\s*Nasc\.|$)/i);
        if (m2) {
            return { codigo: m2[1].trim(), nome: m2[2].trim() };
        }
        return null;
    }

    function extrairErroSigeduca(doc) {
        if (!doc) return "";
        const ev = doc.getElementById("gxErrorViewer");
        if (ev && ev.textContent.trim()) {
            return ev.textContent.replace(/\s+/g, " ").trim();
        }
        return "";
    }

    function extrairUrlTelaDocumento(html, baseUrl) {
        if (!html) return "";
        const m = html.match(/hwgedteladocumento\.aspx\?[^"'\\\s<>]+/i);
        if (!m) return "";
        const limpo = m[0]
            .replace(/\\u0026/gi, "&")
            .replace(/&amp;/gi, "&");
        return resolverUrl(limpo, baseUrl);
    }

    // Busca o histórico direto do servidor (sem abrir janela, sem abrir tela de impressão)
    // Baseado no fluxo real do SigEduca: HWGedValidacaoHistorico.aspx -> hwgedteladocumento.aspx?0,36
    async function buscarDocumentoHistorico(codigo, tipoEnsino, sitHistorico) {
        const codStr = String(codigo).trim();
        const modos = ["2", "3"];
        let ultimoErro = "Histórico não encontrado para este tipo de ensino.";

        for (const modo of modos) {
            const validacaoUrl = new URL(
                `/ged/HWGedValidacaoHistorico.aspx?${modo},${encodeURIComponent(codStr)},${encodeURIComponent(tipoEnsino)},${encodeURIComponent(sitHistorico)},HWMGedHistorico`,
                window.location.origin
            ).href;

            const r1 = await fetchHtml(validacaoUrl);

            // Caso 1: o servidor já redirecionou (HTTP 302) direto para o documento com #content
            const content1 = r1.doc.getElementById("content");
            if (content1) {
                const info1 = extrairAlunoDoDocumento(content1);
                if (info1 && info1.codigo === codStr) {
                    return { doc: r1.doc, content: content1, url: r1.url, aluno: info1 };
                }
            }

            const erro1 = extrairErroSigeduca(r1.doc);
            if (erro1) ultimoErro = erro1;

            // Caso 2: o servidor gravou o documento na sessão e retornou a URL do hwgedteladocumento (ou padrão ?0,36)
            const urlDoc =
                extrairUrlTelaDocumento(r1.html, r1.url) ||
                new URL("/ged/hwgedteladocumento.aspx?0,36", window.location.origin).href;

            const r2 = await fetchHtml(urlDoc);
            const content2 = r2.doc.getElementById("content");
            if (content2) {
                const info2 = extrairAlunoDoDocumento(content2);
                if (info2 && info2.codigo === codStr) {
                    return { doc: r2.doc, content: content2, url: r2.url, aluno: info2 };
                }
                if (info2 && info2.codigo !== codStr) {
                    ultimoErro = `Servidor retornou aluno ${info2.codigo} em vez de ${codStr} (provavelmente sem histórico neste ensino).`;
                }
            } else {
                const erro2 = extrairErroSigeduca(r2.doc);
                if (erro2) ultimoErro = erro2;
            }
        }

        throw new Error(ultimoErro);
    }

    // Detecta o MIME real da imagem pelos magic bytes (himagemtexto.aspx envia Content-Type: text/html)
    function detectarMimeImagem(bytes) {
        if (!bytes || bytes.length < 4) return "";
        if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
        if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
        if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
        if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
        if (
            bytes.length >= 12 &&
            bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
            bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
        ) {
            return "image/webp";
        }
        return "";
    }

    // Converte imagem para Data URI pelos bytes reais (funciona mesmo quando o servidor manda Content-Type: text/html)
    async function imagemParaDataUrl(absUrl, usarCacheGlobal) {
        if (!absUrl || absUrl.startsWith("data:")) return absUrl;
        if (usarCacheGlobal && imageCache.has(absUrl)) return imageCache.get(absUrl);

        try {
            const resp = await fetch(absUrl, {
                credentials: "same-origin",
                cache: "no-store"
            });
            if (!resp.ok) return absUrl;

            const buffer = await resp.arrayBuffer();
            if (!buffer || buffer.byteLength === 0) return absUrl;

            const bytes = new Uint8Array(buffer);
            let mime = detectarMimeImagem(bytes);
            if (!mime) {
                const ct = (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
                if (ct.startsWith("image/")) mime = ct;
            }

            if (!mime) {
                console.warn("[Históricos HTML] Recurso não é imagem:", absUrl);
                return absUrl;
            }

            const blob = new Blob([buffer], { type: mime });
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });

            if (usarCacheGlobal) {
                imageCache.set(absUrl, dataUrl);
            }
            return dataUrl;
        } catch (_) {
            return absUrl;
        }
    }

    // Coleta os estilos da página original (Tema_GED.css com cache global + blocos <style> do head)
    async function obterEstilosDocumento(doc, urlOrigem) {
        const partes = [];

        if (doc) {
            const links = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'));
            for (const link of links) {
                const href = link.getAttribute("href") || "";
                const absHref = resolverUrl(href, urlOrigem);
                if (!absHref) continue;

                if (cssCache.has(absHref)) {
                    partes.push(cssCache.get(absHref));
                    continue;
                }

                try {
                    const resp = await fetch(absHref, { credentials: "same-origin" });
                    if (resp.ok) {
                        const cssTexto = await resp.text();
                        cssCache.set(absHref, cssTexto);
                        partes.push(cssTexto);
                    }
                } catch (_) {}
            }

            const stylesHead = doc.head ? Array.from(doc.head.querySelectorAll("style")) : [];
            for (const st of stylesHead) {
                if (st.textContent && st.textContent.trim()) {
                    partes.push(st.textContent);
                }
            }
        }

        partes.push(
            "thead { display: table-header-group; }\n" +
            "tfoot { display: table-footer-group; }\n" +
            "table { text-align: left; }"
        );

        return partes.join("\n\n");
    }

    // Monta o HTML fiel ao SigEduca contendo SOMENTE o #content (sem GeneXus, sem GXState, sem POPUP, sem window.print)
    // Sem <!DOCTYPE html> de propósito para preservar o Quirks Mode original (bordas e alinhamento à esquerda das disciplinas)
    async function gerarHtmlPuro(docOriginal, contentOriginal, urlOrigem, titulo, embutirImagens) {
        const estilosCss = await obterEstilosDocumento(docOriginal, urlOrigem);
        const clone = contentOriginal.cloneNode(true);

        // Remove qualquer <script> interno (incluindo window.print())
        clone.querySelectorAll("script").forEach((s) => s.remove());

        const imgs = Array.from(clone.querySelectorAll("img"));
        if (imgs.length > 0) {
            // Cache temporário apenas dentro do mesmo aluno para evitar fetches repetidos da mesma URL
            const docImgCache = new Map();

            await Promise.all(
                imgs.map(async (img) => {
                    const srcRaw = img.getAttribute("src") || "";
                    const savedUrl = img.getAttribute("_fcksavedurl") || "";
                    const absUrl = resolverUrl(srcRaw || savedUrl, urlOrigem);
                    if (!absUrl) return;

                    let finalSrc = absUrl;
                    if (embutirImagens) {
                        if (!docImgCache.has(absUrl)) {
                            const usarCacheGlobal = !/himagemtexto/i.test(absUrl);
                            docImgCache.set(absUrl, imagemParaDataUrl(absUrl, usarCacheGlobal));
                        }
                        finalSrc = await docImgCache.get(absUrl);
                    }

                    img.setAttribute("src", finalSrc);
                    img.removeAttribute("_fcksavedurl");
                })
            );
        }

        return `<html>
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<title>${escaparHtml(titulo)}</title>
<style>
${estilosCss}
</style>
</head>
<body class="Form">
${clone.outerHTML}
</body>
</html>`;
    }

    function baixarHtmlImediato(nomeArquivo, conteudoHtml) {
        const blob = new Blob([conteudoHtml], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = nomeArquivo;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        // Mantém o Blob vivo por 60s para o Firefox/Chrome concluir o download sem falha
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // --- Interface enxuta ---
    function preencherSelectDinamico(idOrigem, idDestino, valorPadrao) {
        const origem = document.getElementById(idOrigem);
        const destino = document.getElementById(idDestino);
        if (!destino) return;

        destino.innerHTML = "";
        if (origem && origem.options && origem.options.length > 0) {
            Array.from(origem.options).forEach((opt) => {
                const o = document.createElement("option");
                o.value = opt.value;
                o.textContent = opt.textContent.trim();
                destino.appendChild(o);
            });
            if (valorPadrao !== undefined && Array.from(destino.options).some((o) => o.value === valorPadrao)) {
                destino.value = valorPadrao;
            }
        } else {
            const o = document.createElement("option");
            o.value = valorPadrao || "";
            o.textContent = valorPadrao === "F" ? "Ensino Fundamental" : (valorPadrao || "Padrão");
            destino.appendChild(o);
        }
    }

    carregarEstado();

    const painel = document.createElement("div");
    painel.style.cssText = [
        "position:fixed",
        "bottom:10px",
        "left:10px",
        "width:275px",
        "background:rgba(255,255,255,0.97)",
        "border:1px solid #1f2937",
        "padding:8px",
        "z-index:999999",
        "font-family:Arial,sans-serif",
        "font-size:12px",
        "border-radius:6px",
        "box-shadow:0 3px 10px rgba(0,0,0,0.22)",
        "color:#111827"
    ].join(";");

    painel.innerHTML = `
        <div id="cabecalhoPainel"
            style="cursor:pointer;font-weight:bold;margin-bottom:6px;background:#1f2937;color:#fff;padding:5px 6px;border-radius:4px;text-align:center;">
            Históricos HTML Puro v4.1 ▼
        </div>
        <div id="conteudoPainel">
            <textarea id="listaAlunos" placeholder="Códigos dos alunos..."
                style="width:100%;height:74px;font-size:12px;box-sizing:border-box;resize:vertical;"></textarea>

            <div style="display:flex;gap:5px;margin-top:5px;">
                <select id="selTipoEnsino" title="Tipo de ensino" style="flex:1;font-size:11px;"></select>
                <select id="selSitHistorico" title="Situação do histórico" style="flex:1;font-size:11px;"></select>
            </div>

            <label style="display:flex;align-items:center;gap:5px;font-size:11px;margin:6px 0;" title="Embute brasão e textos verticais dentro do próprio HTML (arquivo único, sem pasta _files)">
                <input id="chkEmbutirImg" type="checkbox" checked>
                Embutir imagens no HTML (arquivo único)
            </label>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
                <button id="btnIniciar" style="grid-column:span 2;padding:6px;font-weight:bold;background:#0f766e;color:#fff;border:none;border-radius:4px;cursor:pointer;">Iniciar Downloads</button>
                <button id="btnPausar" style="padding:4px;cursor:pointer;">Pausar</button>
                <button id="btnContinuar" style="padding:4px;cursor:pointer;">Continuar</button>
                <button id="btnRetomarSessao" style="padding:4px;cursor:pointer;">Retomar fila</button>
                <button id="btnCancelar" style="padding:4px;cursor:pointer;">Limpar</button>
            </div>

            <div id="status" style="margin-top:6px;font-weight:bold;font-size:11px;word-break:break-word;min-height:16px;"></div>
            <div id="ultimoArquivoBox" style="margin-top:3px;font-size:10px;color:#4b5563;word-break:break-word;"></div>
        </div>
    `;
    document.body.appendChild(painel);

    preencherSelectDinamico("vTIPOENSINO", "selTipoEnsino", "F");
    preencherSelectDinamico("vIMPRIMIRSITUACAOHISTORICO", "selSitHistorico", "0");

    function log(msg) {
        const el = document.getElementById("status");
        if (el) el.innerText = msg;
    }

    function setUltimoArquivo(nome) {
        const box = document.getElementById("ultimoArquivoBox");
        if (box) box.innerText = nome ? `Último: ${nome}` : "";
    }

    if (lista.length > 0) {
        document.getElementById("listaAlunos").value = lista.join("\n");
        log(`Fila salva (${index}/${lista.length}).`);
    }

    document.getElementById("cabecalhoPainel").onclick = function () {
        const conteudo = document.getElementById("conteudoPainel");
        painelAberto = !painelAberto;
        conteudo.style.display = painelAberto ? "block" : "none";
        this.innerText = painelAberto ? "Históricos HTML Puro v4.1 ▼" : "Históricos HTML Puro v4.1 ▲";
    };

    async function executarLoop() {
        if (executando) return;
        executando = true;

        try {
            while (index < lista.length) {
                if (cancelled) {
                    log("Cancelado.");
                    break;
                }
                if (paused) {
                    log(`Pausado (${index + 1}/${lista.length}).`);
                    break;
                }

                const codigo = lista[index];
                const tipoEnsino = document.getElementById("selTipoEnsino").value;
                const sitHistorico = document.getElementById("selSitHistorico").value;
                const embutirImagens = document.getElementById("chkEmbutirImg").checked;

                salvarEstado();
                log(`(${index + 1}/${lista.length}) Buscando aluno ${codigo}...`);

                try {
                    const captura = await buscarDocumentoHistorico(codigo, tipoEnsino, sitHistorico);
                    if (cancelled || paused) break;

                    const codLimpo = sanitizarNomeArquivo(captura.aluno.codigo || codigo);
                    const nomeLimpo = sanitizarNomeArquivo(captura.aluno.nome);
                    const titulo = nomeLimpo ? `${codLimpo} - ${nomeLimpo}` : codLimpo;
                    const nomeArquivo = `${titulo}.html`;

                    log(`(${index + 1}/${lista.length}) Salvando ${nomeArquivo}...`);
                    const htmlPuro = await gerarHtmlPuro(captura.doc, captura.content, captura.url, titulo, embutirImagens);
                    baixarHtmlImediato(nomeArquivo, htmlPuro);

                    resultados.ok++;
                    setUltimoArquivo(nomeArquivo);
                    console.log(`[Históricos HTML] OK: ${nomeArquivo}`);
                } catch (err) {
                    console.error(`[Históricos HTML] Falha em ${codigo}:`, err);
                    resultados.erro.push(codigo);
                    log(`Falha em ${codigo}: ${err.message}`);
                }

                index++;
                salvarEstado();

                // Pequena pausa para o navegador (especialmente Firefox) enfileirar cada download sem descartar
                if (index < lista.length && !cancelled && !paused) {
                    await esperar(350);
                }
            }

            if (index >= lista.length && !cancelled && !paused) {
                try {
                    sessionStorage.removeItem(STORAGE_KEY);
                } catch (_) {}
                const falhas = resultados.erro.length ? ` | Falhas: ${resultados.erro.join(", ")}` : "";
                log(`Concluído! Baixados: ${resultados.ok}${falhas}`);
            }
        } finally {
            executando = false;
        }
    }

    document.getElementById("btnIniciar").onclick = function () {
        const texto = document.getElementById("listaAlunos").value || "";
        lista = texto
            .split(/[\n,;\s]+/)
            .map((item) => item.trim())
            .filter((item) => item.length > 0);

        if (!lista.length) {
            alert("Nenhum código de aluno encontrado.");
            return;
        }

        cancelled = false;
        paused = false;
        index = 0;
        resultados = { ok: 0, erro: [] };
        salvarEstado();
        executarLoop();
    };

    document.getElementById("btnRetomarSessao").onclick = function () {
        carregarEstado();
        if (!lista.length || index >= lista.length) {
            log("Sem fila pendente.");
            return;
        }
        cancelled = false;
        paused = false;
        executarLoop();
    };

    document.getElementById("btnPausar").onclick = function () {
        paused = true;
        log("Pausando...");
    };

    document.getElementById("btnContinuar").onclick = function () {
        if (cancelled) return;
        paused = false;
        executarLoop();
    };

    document.getElementById("btnCancelar").onclick = function () {
        cancelled = true;
        paused = false;
        lista = [];
        index = 0;
        setUltimoArquivo("");
        try {
            sessionStorage.removeItem(STORAGE_KEY);
        } catch (_) {}
        log("Fila limpa.");
    };
})();
