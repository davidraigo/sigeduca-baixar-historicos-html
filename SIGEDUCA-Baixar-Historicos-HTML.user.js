// ==UserScript==
// @name         SIGEDUCA - Baixar Históricos em HTML
// @namespace    https://github.com/davidraigo/sigeduca-baixar-historicos-html
// @version      4.2.1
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
    const CARIMBOS_KEY = "sige_carimbos_html_v1";

    let paused = false;
    let cancelled = false;
    let executando = false;
    let lista = [];
    let index = 0;
    let painelAberto = true;
    let carimbosAberto = false;
    let carimbosConfig = { ativo: false, diretor: "", secretario: "" };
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

    function salvarCarimbos() {
        try {
            localStorage.setItem(CARIMBOS_KEY, JSON.stringify(carimbosConfig));
        } catch (_) {}
    }

    function carregarCarimbos() {
        try {
            const raw = localStorage.getItem(CARIMBOS_KEY);
            if (!raw) return;
            const data = JSON.parse(raw);
            if (data && typeof data === "object") {
                carimbosConfig = {
                    ativo: Boolean(data.ativo),
                    diretor: typeof data.diretor === "string" ? data.diretor : "",
                    secretario: typeof data.secretario === "string" ? data.secretario : ""
                };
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

    // Substitui os spans "Diretor(a)" e "Secretário(a)" dentro do clone de #content (mesma lógica do Carimbador GED)
    function formatarTextoCarimbo(texto) {
        return String(texto || "")
            .replace(/\r\n/g, "\n")
            .split("\n")
            .map((linha) => linha.trim())
            .filter((linha) => linha.length > 0);
    }

    function aplicarCarimbos(contentEl, diretorTexto, secretarioTexto) {
        if (!contentEl) return;
        const linhasDiretor = formatarTextoCarimbo(diretorTexto);
        const linhasSecretario = formatarTextoCarimbo(secretarioTexto);
        if (!linhasDiretor.length && !linhasSecretario.length) return;

        const spans = contentEl.querySelectorAll("span");
        for (const span of spans) {
            // Prioriza o span mais interno (evita sobrescrever spans aninhados do GeneXus)
            if (span.querySelector("span")) continue;

            const txt = (span.textContent || "").trim();
            let linhas = null;
            if (linhasDiretor.length && (txt === "Diretor(a)" || txt === "Diretor(a) Escolar")) {
                linhas = linhasDiretor;
            } else if (linhasSecretario.length && (txt === "Secretário(a)" || txt === "Secretário(a) Escolar")) {
                linhas = linhasSecretario;
            }

            if (linhas) {
                span.setAttribute(
                    "style",
                    "white-space: pre-line; font-family: Arial, sans-serif; font-size: 12px; line-height: 1.25; display: inline-block; text-align: center;"
                );
                span.innerHTML = linhas.map(escaparHtml).join("<br>");
            }
        }
    }

    // Monta o HTML fiel ao SigEduca contendo SOMENTE o #content (sem GeneXus, sem GXState, sem POPUP, sem window.print)
    // Sem <!DOCTYPE html> de propósito para preservar o Quirks Mode original (bordas e alinhamento à esquerda das disciplinas)
    async function gerarHtmlPuro(docOriginal, contentOriginal, urlOrigem, titulo, embutirImagens, carimbos) {
        const estilosCss = await obterEstilosDocumento(docOriginal, urlOrigem);
        const clone = contentOriginal.cloneNode(true);

        // Remove qualquer <script> interno (incluindo window.print())
        clone.querySelectorAll("script").forEach((s) => s.remove());

        if (carimbos && carimbos.ativo) {
            aplicarCarimbos(clone, carimbos.diretor, carimbos.secretario);
        }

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

    // --- Interface com identidade visual SEDUC-MT / SIGEDUCA ---
    function injetarEstilosPainel() {
        if (document.getElementById("sige-ht-styles")) return;
        const style = document.createElement("style");
        style.id = "sige-ht-styles";
        style.textContent = `
            .sige-ht-panel {
                position: fixed;
                bottom: 14px;
                left: 14px;
                width: 300px;
                background: #f4f5f7;
                border: 1px solid #bec9cf;
                border-radius: 8px;
                overflow: hidden;
                z-index: 999999;
                font-family: 'Calibri', 'Segoe UI', Arial, Helvetica, sans-serif;
                font-size: 13px;
                color: #212529;
                box-shadow: 0 6px 20px rgba(0, 4, 68, 0.22);
                box-sizing: border-box;
            }
            .sige-ht-panel *, .sige-ht-panel *::before, .sige-ht-panel *::after {
                box-sizing: border-box;
            }
            .sige-ht-header {
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 9px 11px;
                background: linear-gradient(90deg, #000444 0%, #1d357f 40%, #1d357f 60%, #000444 100%);
                border-bottom: 3px solid #0071bb;
                color: #ffffff;
                user-select: none;
            }
            .sige-ht-header:hover {
                background: linear-gradient(90deg, #000444 0%, #152e75 40%, #152e75 60%, #000444 100%);
            }
            .sige-ht-title-group {
                display: flex;
                align-items: center;
                gap: 7px;
                min-width: 0;
            }
            .sige-ht-icon {
                width: 18px;
                height: 18px;
                flex-shrink: 0;
                display: block;
            }
            .sige-ht-title {
                font-size: 12px;
                font-weight: 700;
                letter-spacing: 0.6px;
                text-transform: uppercase;
                line-height: 1.15;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .sige-ht-subtitle {
                font-size: 10px;
                font-weight: 400;
                color: #d0d7df;
                letter-spacing: 0.3px;
                line-height: 1.15;
            }
            .sige-ht-toggle {
                font-size: 11px;
                color: #ffffff;
                background: rgba(255, 255, 255, 0.14);
                border: 1px solid rgba(255, 255, 255, 0.25);
                border-radius: 4px;
                padding: 2px 6px;
                line-height: 1.2;
                flex-shrink: 0;
            }
            .sige-ht-body {
                padding: 10px;
                background: #f4f5f7;
            }
            .sige-ht-label-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                margin-bottom: 4px;
            }
            .sige-ht-label {
                font-size: 11px;
                font-weight: 700;
                color: #1d357f;
                text-transform: uppercase;
                letter-spacing: 0.4px;
            }
            .sige-ht-badge {
                font-size: 10px;
                font-weight: 600;
                color: #1d357f;
                background: #d0d7df;
                padding: 1px 6px;
                border-radius: 10px;
            }
            .sige-ht-textarea {
                width: 100%;
                height: 76px;
                padding: 6px 8px;
                font-family: Consolas, 'Courier New', monospace;
                font-size: 12px;
                color: #212529;
                background: #ffffff;
                border: 1px solid #bec9cf;
                border-radius: 5px;
                resize: vertical;
                outline: none;
                transition: border-color 0.15s ease, box-shadow 0.15s ease;
            }
            .sige-ht-textarea:focus,
            .sige-ht-select:focus {
                border-color: #0071bb;
                box-shadow: 0 0 0 2px rgba(0, 113, 187, 0.18);
            }
            .sige-ht-grid-2 {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
                margin-top: 8px;
            }
            .sige-ht-field {
                display: flex;
                flex-direction: column;
                gap: 3px;
                min-width: 0;
            }
            .sige-ht-field-label {
                font-size: 10px;
                font-weight: 700;
                color: #505050;
                text-transform: uppercase;
                letter-spacing: 0.3px;
            }
            .sige-ht-select {
                width: 100%;
                padding: 4px 6px;
                font-family: inherit;
                font-size: 11px;
                color: #212529;
                background: #ffffff;
                border: 1px solid #bec9cf;
                border-radius: 5px;
                outline: none;
                cursor: pointer;
                transition: border-color 0.15s ease, box-shadow 0.15s ease;
            }
            .sige-ht-primary-wrap {
                display: flex;
                justify-content: center;
                margin: 10px 0 7px;
            }
            .sige-ht-actions {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
            }
            .sige-ht-btn {
                padding: 6px 8px;
                font-family: inherit;
                font-size: 11px;
                font-weight: 700;
                letter-spacing: 0.3px;
                border-radius: 5px;
                cursor: pointer;
                transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
                border: 1px solid #bec9cf;
                background: #ffffff;
                color: #1d357f;
            }
            .sige-ht-btn:hover {
                background: #d0d7df;
                border-color: #818e94;
            }
            .sige-ht-btn:active {
                transform: translateY(0.5px);
            }
            .sige-ht-btn-primary {
                padding: 9px 24px;
                font-size: 12px;
                text-transform: uppercase;
                letter-spacing: 0.6px;
                background: #1d357f;
                border-color: #152e75;
                color: #ffffff;
                min-width: 185px;
            }
            .sige-ht-btn-primary:hover {
                background: #0071bb;
                border-color: #005b96;
                color: #ffffff;
            }
            .sige-ht-status-box {
                margin-top: 8px;
                padding: 6px 8px;
                background: #ffffff;
                border: 1px solid #d0d7df;
                border-left: 3px solid #0071bb;
                border-radius: 4px;
            }
            .sige-ht-progress-track {
                width: 100%;
                height: 5px;
                background: #d0d7df;
                border-radius: 3px;
                overflow: hidden;
                margin-bottom: 5px;
                display: none;
            }
            .sige-ht-progress-fill {
                height: 100%;
                width: 0%;
                background: #0071bb;
                transition: width 0.2s ease;
            }
            .sige-ht-status-text {
                font-weight: 700;
                font-size: 11px;
                color: #1d357f;
                word-break: break-word;
                min-height: 15px;
            }
            .sige-ht-last-file {
                margin-top: 2px;
                font-size: 10px;
                color: #505050;
                word-break: break-word;
            }
            .sige-ht-stamp-box {
                margin-top: 8px;
                background: #eef2f6;
                border: 1px solid #d0d7df;
                border-radius: 5px;
                overflow: hidden;
            }
            .sige-ht-stamp-bar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
                padding: 5px 8px;
            }
            .sige-ht-stamp-check {
                display: flex;
                align-items: center;
                gap: 5px;
                font-size: 11px;
                font-weight: 700;
                color: #1d357f;
                cursor: pointer;
                user-select: none;
            }
            .sige-ht-stamp-check input[type="checkbox"] {
                margin: 0;
                accent-color: #1d357f;
                cursor: pointer;
            }
            .sige-ht-stamp-toggle {
                background: #ffffff;
                border: 1px solid #bec9cf;
                border-radius: 4px;
                padding: 2px 7px;
                font-family: inherit;
                font-size: 10px;
                font-weight: 700;
                color: #1d357f;
                cursor: pointer;
                white-space: nowrap;
            }
            .sige-ht-stamp-toggle:hover {
                background: #d0d7df;
            }
            .sige-ht-stamp-drawer {
                display: none;
                padding: 7px 8px 8px;
                border-top: 1px solid #d0d7df;
                background: #f9fafb;
            }
            .sige-ht-stamp-drawer .sige-ht-textarea {
                height: 54px;
                font-family: inherit;
                font-size: 11px;
                margin-bottom: 6px;
            }
            .sige-ht-stamp-save {
                width: 100%;
                padding: 5px 8px;
                font-size: 11px;
            }
            .sige-ht-stamp-hint {
                font-size: 10px;
                color: #505050;
                margin-bottom: 5px;
            }
        `;
        document.head.appendChild(style);
    }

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
    carregarCarimbos();
    injetarEstilosPainel();

    const painel = document.createElement("div");
    painel.className = "sige-ht-panel";

    painel.innerHTML = `
        <div id="cabecalhoPainel" class="sige-ht-header" title="Clique para minimizar ou expandir">
            <div class="sige-ht-title-group">
                <svg class="sige-ht-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <path d="M12 18v-6"></path>
                    <polyline points="9 15 12 18 15 15"></polyline>
                </svg>
                <div>
                    <div class="sige-ht-title">Download de Históricos</div>
                    <div class="sige-ht-subtitle">SIGEDUCA • SEDUC-MT • v4.2.1</div>
                </div>
            </div>
            <span id="toggleIconPainel" class="sige-ht-toggle">▼</span>
        </div>
        <div id="conteudoPainel" class="sige-ht-body">
            <div class="sige-ht-label-row">
                <label for="listaAlunos" class="sige-ht-label">Códigos dos alunos</label>
                <span id="contadorCodigos" class="sige-ht-badge">0 itens</span>
            </div>
            <textarea id="listaAlunos" class="sige-ht-textarea" placeholder="Cole um código por linha, vírgula ou espaço..."></textarea>

            <div class="sige-ht-grid-2">
                <div class="sige-ht-field">
                    <label for="selTipoEnsino" class="sige-ht-field-label">Tipo de ensino</label>
                    <select id="selTipoEnsino" class="sige-ht-select" title="Tipo de ensino"></select>
                </div>
                <div class="sige-ht-field">
                    <label for="selSitHistorico" class="sige-ht-field-label">Situação</label>
                    <select id="selSitHistorico" class="sige-ht-select" title="Situação do histórico"></select>
                </div>
            </div>

            <div class="sige-ht-stamp-box">
                <div class="sige-ht-stamp-bar">
                    <label class="sige-ht-stamp-check" title="Insere os dados de Diretor(a) e Secretário(a) no rodapé de cada histórico">
                        <input id="chkImprimirCarimbos" type="checkbox">
                        Imprimir carimbos
                    </label>
                    <button id="btnToggleCarimbos" type="button" class="sige-ht-stamp-toggle">Configurar ▾</button>
                </div>
                <div id="gavetaCarimbos" class="sige-ht-stamp-drawer">
                    <div class="sige-ht-stamp-hint">Cole os dados uma vez — ficam salvos neste navegador.</div>
                    <label for="txtCarimboDiretor" class="sige-ht-field-label">Diretor(a)</label>
                    <textarea id="txtCarimboDiretor" class="sige-ht-textarea" placeholder="Nome&#10;Diretor(a) Escolar&#10;Portaria nº ...&#10;Matrícula: ..."></textarea>
                    <label for="txtCarimboSecretario" class="sige-ht-field-label">Secretário(a)</label>
                    <textarea id="txtCarimboSecretario" class="sige-ht-textarea" placeholder="Nome&#10;Secretário(a) Escolar&#10;Portaria ...&#10;Matrícula: ..."></textarea>
                    <button id="btnSalvarCarimbos" type="button" class="sige-ht-btn sige-ht-stamp-save">Salvar e recolher</button>
                </div>
            </div>

            <div class="sige-ht-primary-wrap">
                <button id="btnIniciar" class="sige-ht-btn sige-ht-btn-primary">Iniciar Downloads</button>
            </div>

            <div class="sige-ht-actions">
                <button id="btnPausar" class="sige-ht-btn">Pausar</button>
                <button id="btnContinuar" class="sige-ht-btn">Continuar</button>
            </div>

            <div class="sige-ht-status-box">
                <div id="barraProgressoWrap" class="sige-ht-progress-track">
                    <div id="barraProgressoFill" class="sige-ht-progress-fill"></div>
                </div>
                <div id="status" class="sige-ht-status-text">Pronto para iniciar.</div>
                <div id="ultimoArquivoBox" class="sige-ht-last-file"></div>
            </div>
        </div>
    `;
    document.body.appendChild(painel);

    preencherSelectDinamico("vTIPOENSINO", "selTipoEnsino", "F");
    preencherSelectDinamico("vIMPRIMIRSITUACAOHISTORICO", "selSitHistorico", "0");

    function atualizarContadorCodigos() {
        const badge = document.getElementById("contadorCodigos");
        const campo = document.getElementById("listaAlunos");
        if (!badge || !campo) return;
        const qtd = (campo.value || "")
            .split(/[\n,;\s]+/)
            .map((item) => item.trim())
            .filter((item) => item.length > 0).length;
        badge.innerText = qtd === 1 ? "1 item" : `${qtd} itens`;
    }

    function atualizarProgresso(atual, total) {
        const wrap = document.getElementById("barraProgressoWrap");
        const fill = document.getElementById("barraProgressoFill");
        if (!wrap || !fill) return;
        if (!total || total <= 0) {
            wrap.style.display = "none";
            fill.style.width = "0%";
            return;
        }
        wrap.style.display = "block";
        const pct = Math.max(0, Math.min(100, Math.round((atual / total) * 100)));
        fill.style.width = `${pct}%`;
    }

    function log(msg) {
        const el = document.getElementById("status");
        if (el) el.innerText = msg;
    }

    function setUltimoArquivo(nome) {
        const box = document.getElementById("ultimoArquivoBox");
        if (box) box.innerText = nome ? `Último: ${nome}` : "";
    }

    document.getElementById("listaAlunos").addEventListener("input", atualizarContadorCodigos);

    const chkCarimbos = document.getElementById("chkImprimirCarimbos");
    const btnToggleCarimbos = document.getElementById("btnToggleCarimbos");
    const gavetaCarimbos = document.getElementById("gavetaCarimbos");
    const txtCarimboDiretor = document.getElementById("txtCarimboDiretor");
    const txtCarimboSecretario = document.getElementById("txtCarimboSecretario");
    const btnSalvarCarimbos = document.getElementById("btnSalvarCarimbos");

    function atualizarBotaoCarimbos() {
        if (!btnToggleCarimbos) return;
        const temDados =
            formatarTextoCarimbo(carimbosConfig.diretor).length > 0 ||
            formatarTextoCarimbo(carimbosConfig.secretario).length > 0;
        if (carimbosAberto) {
            btnToggleCarimbos.innerText = "Fechar ▴";
        } else {
            btnToggleCarimbos.innerText = temDados ? "Editar ▾" : "Configurar ▾";
        }
    }

    function definirGavetaCarimbos(aberto) {
        carimbosAberto = Boolean(aberto);
        if (gavetaCarimbos) gavetaCarimbos.style.display = carimbosAberto ? "block" : "none";
        atualizarBotaoCarimbos();
    }

    chkCarimbos.checked = carimbosConfig.ativo;
    txtCarimboDiretor.value = carimbosConfig.diretor;
    txtCarimboSecretario.value = carimbosConfig.secretario;
    atualizarBotaoCarimbos();

    chkCarimbos.addEventListener("change", () => {
        carimbosConfig.ativo = chkCarimbos.checked;
        salvarCarimbos();
        const temDados =
            formatarTextoCarimbo(carimbosConfig.diretor).length > 0 ||
            formatarTextoCarimbo(carimbosConfig.secretario).length > 0;
        if (carimbosConfig.ativo && !temDados) {
            definirGavetaCarimbos(true);
            log("Cole os dados do diretor e secretário e salve.");
        }
    });

    btnToggleCarimbos.addEventListener("click", () => {
        definirGavetaCarimbos(!carimbosAberto);
    });

    const sincronizarCarimbos = () => {
        carimbosConfig.diretor = txtCarimboDiretor.value;
        carimbosConfig.secretario = txtCarimboSecretario.value;
        salvarCarimbos();
        atualizarBotaoCarimbos();
    };
    txtCarimboDiretor.addEventListener("input", sincronizarCarimbos);
    txtCarimboSecretario.addEventListener("input", sincronizarCarimbos);

    btnSalvarCarimbos.addEventListener("click", () => {
        sincronizarCarimbos();
        const temDados =
            formatarTextoCarimbo(carimbosConfig.diretor).length > 0 ||
            formatarTextoCarimbo(carimbosConfig.secretario).length > 0;
        if (temDados && !chkCarimbos.checked) {
            chkCarimbos.checked = true;
            carimbosConfig.ativo = true;
            salvarCarimbos();
        }
        definirGavetaCarimbos(false);
        log(temDados ? "Carimbos salvos." : "Campos de carimbo vazios.");
    });

    if (lista.length > 0) {
        document.getElementById("listaAlunos").value = lista.join("\n");
        atualizarProgresso(index, lista.length);
        log(`Fila salva (${index}/${lista.length}).`);
    }
    atualizarContadorCodigos();

    document.getElementById("cabecalhoPainel").onclick = function () {
        const conteudo = document.getElementById("conteudoPainel");
        const toggle = document.getElementById("toggleIconPainel");
        painelAberto = !painelAberto;
        conteudo.style.display = painelAberto ? "block" : "none";
        if (toggle) toggle.innerText = painelAberto ? "▼" : "▲";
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
                const embutirImagens = true;

                salvarEstado();
                atualizarProgresso(index, lista.length);
                log(`(${index + 1}/${lista.length}) Buscando aluno ${codigo}...`);

                try {
                    const captura = await buscarDocumentoHistorico(codigo, tipoEnsino, sitHistorico);
                    if (cancelled || paused) break;

                    const codLimpo = sanitizarNomeArquivo(captura.aluno.codigo || codigo);
                    const nomeLimpo = sanitizarNomeArquivo(captura.aluno.nome);
                    const titulo = nomeLimpo ? `${codLimpo} - ${nomeLimpo}` : codLimpo;
                    const nomeArquivo = `${titulo}.html`;

                    log(`(${index + 1}/${lista.length}) Salvando ${nomeArquivo}...`);
                    const htmlPuro = await gerarHtmlPuro(captura.doc, captura.content, captura.url, titulo, embutirImagens, carimbosConfig);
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
                atualizarProgresso(index, lista.length);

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

    document.getElementById("btnPausar").onclick = function () {
        paused = true;
        log("Pausando...");
    };

    document.getElementById("btnContinuar").onclick = function () {
        if (cancelled) return;
        paused = false;
        executarLoop();
    };
})();
