#!/usr/bin/env node
/* compilar.js — abre o Chromium uma vez e roda o motor do cluster (assets/k8ssim.js).
 *
 * Usado por tools/k8s.js (CLI dos autores), tools/verificar-saidas.js (pares pre.out) e pelos
 * testadores. O banco de provas é o tools/avaliar.html, que carrega js-yaml + k8ssim.
 */
"use strict";

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const RAIZ = path.join(__dirname, "..");

const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".data": "application/octet-stream"
};

function acharChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(os.homedir(), ".cache/puppeteer/chrome");
  try {
    const dirs = fs.readdirSync(base).filter((d) => d.startsWith("linux-")).sort().reverse();
    for (const d of dirs) {
      const p = path.join(base, d, "chrome-linux64/chrome");
      if (fs.existsSync(p)) return p;
    }
  } catch (e) { /* sem cache */ }
  return undefined;
}

function servidor() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p.endsWith("/")) p += "index.html";
      const alvo = path.join(RAIZ, p);
      if (!alvo.startsWith(RAIZ)) { res.writeHead(403).end("fora"); return; }
      fs.readFile(alvo, (err, dados) => {
        if (err) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("404 " + p); return; }
        const ext = path.extname(alvo);
        /* html/js/css sempre frescos (o autor está editando); wasm/data podem ficar no cache */
        const cache = (ext === ".wasm" || ext === ".data") ? "public, max-age=86400" : "no-store";
        res.writeHead(200, { "content-type": TIPOS[ext] || "application/octet-stream", "cache-control": cache });
        res.end(dados);
      });
    });
    s.listen(0, "127.0.0.1", () => ok({ servidor: s, porta: s.address().port }));
  });
}

/* puppeteer-core: do node_modules daqui, do PUPPETEER_CORE ou de um node_modules vizinho */
function carregarPuppeteer() {
  const tentativas = [process.env.PUPPETEER_CORE, "puppeteer-core"];
  try {
    const base = path.join(os.homedir());
    fs.readdirSync(base).forEach((d) => {
      if (d === "node_modules" || d[0] === ".") return;
      tentativas.push(path.join(base, d, "node_modules/puppeteer-core"));
    });
  } catch (e) { /* sem home legível */ }
  for (const t of tentativas) {
    if (!t) continue;
    try {
      return require(t);
    } catch (e) { /* tenta o próximo */ }
  }
  console.error("não achei puppeteer-core. Rode: npm i -D puppeteer-core (ou aponte PUPPETEER_CORE=/caminho)");
  process.exit(2);
}

/* abre o motor (PostgreSQL de verdade, no Node) e devolve as mesmas funções de antes.
 * Não há navegador aqui: a autoria e os testadores de contrato rodam o próprio banco. */
async function abrir() {
  const { pathToFileURL } = require("url");
  const motor = await import(pathToFileURL(path.join(RAIZ, "assets/pgsim.js")).href);
  return {
    motor,
    /* assinatura compatível com o testador: (codigo, meta, limite, modo, extras) */
    async avaliar(codigo, meta, _limite, _modo, extras) {
      const r = await motor.rodar(codigo, Object.assign({}, extras || {}, { meta: meta || "" }));
      return { ok: r.ok, motivo: r.motivo, saida: r.saida };
    },
    async rodar(codigo, _modo, extras) {
      const r = await motor.rodar(codigo, extras || {});
      return r.saida;
    },
    async rodarLote(itens) {
      const saidas = [];
      for (const it of itens) saidas.push((await motor.rodar(it.codigo, it.extras || {})).saida);
      return saidas;
    },
    async fechar() {
      await motor.fecharBanco();
    },
    /* o testador antigo chamava navegador.close() */
    async close() {
      await motor.fecharBanco();
    }
  };
}

module.exports = { abrir, acharChrome, servidor, RAIZ };
