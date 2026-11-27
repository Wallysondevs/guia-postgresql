#!/usr/bin/env node
/* empacotar.js — o PostgreSQL que o site roda é o MESMO pacote que o autor usa.
 *
 *   node tools/empacotar.js --gerar     copia o dist do @electric-sql/pglite para assets/pglite/
 *                                       e grava assets/vendor.json (versão + sha de cada arquivo)
 *   node tools/empacotar.js --checar    confere o que está publicado com o node_modules
 *
 * O guia não simula SQL: a caixa roda o PostgreSQL de verdade, compilado para wasm (PGlite).
 * Se o wasm publicado não for o do pacote, o site inteiro mente — por isso o sha fica no manifesto.
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const RAIZ = path.join(__dirname, "..");
const ASSETS = path.join(RAIZ, "assets");
const DESTINO = path.join(ASSETS, "pglite");
const MANIFESTO = path.join(ASSETS, "vendor.json");
const ORIGEM = path.join(RAIZ, "node_modules/@electric-sql/pglite/dist");

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex").slice(0, 16);
const versao = (p) => JSON.parse(fs.readFileSync(path.join(RAIZ, "node_modules", p, "package.json"), "utf8")).version;

const EXTENSOES = [".js", ".wasm", ".data"];

function arquivosDoPacote() {
  if (!fs.existsSync(ORIGEM)) {
    console.error("não achei node_modules/@electric-sql/pglite/dist — rode: npm i @electric-sql/pglite@0.6.1");
    process.exit(2);
  }
  return fs.readdirSync(ORIGEM).filter((f) => EXTENSOES.includes(path.extname(f)) && !f.endsWith(".map")).sort();
}

function gerar() {
  const lista = arquivosDoPacote();
  fs.mkdirSync(DESTINO, { recursive: true });
  const manifesto = { pglite: versao("@electric-sql/pglite"), pasta: "pglite", arquivos: {} };
  let total = 0;
  for (const f of lista) {
    const bytes = fs.readFileSync(path.join(ORIGEM, f));
    fs.writeFileSync(path.join(DESTINO, f), bytes);
    manifesto.arquivos[f] = { sha: sha(bytes), bytes: bytes.length };
    total += bytes.length;
  }
  fs.writeFileSync(MANIFESTO, JSON.stringify(manifesto, null, 2) + "\n");
  console.log("publicado assets/pglite/ (" + lista.length + " arquivos, " + Math.round(total / 1024 / 1024) + " MB, PGlite " + manifesto.pglite + ")");
}

function checar() {
  if (!fs.existsSync(MANIFESTO) || !fs.existsSync(DESTINO)) {
    console.error("falta assets/pglite/ ou assets/vendor.json — rode --gerar");
    process.exit(1);
  }
  const m = JSON.parse(fs.readFileSync(MANIFESTO, "utf8"));
  let problemas = 0;
  let total = 0;
  for (const [f, info] of Object.entries(m.arquivos || {})) {
    const alvo = path.join(DESTINO, f);
    if (!fs.existsSync(alvo)) { console.error("falta assets/pglite/" + f); problemas++; continue; }
    const bytes = fs.readFileSync(alvo);
    total += bytes.length;
    if (sha(bytes) !== info.sha) { console.error("assets/pglite/" + f + " não é o arquivo do manifesto (sha mudou)"); problemas++; }
    else if (bytes.length !== info.bytes) { console.error("assets/pglite/" + f + " mudou de tamanho"); problemas++; }
  }
  if (!problemas) console.log("assets/pglite/ confere com o manifesto (" + Object.keys(m.arquivos).length + " arquivos, " + Math.round(total / 1024 / 1024) + " MB)");
  const v = versao("@electric-sql/pglite");
  if (v !== m.pglite) { console.error("o manifesto diz PGlite " + m.pglite + " e o node_modules tem " + v + " — rode --gerar"); problemas++; }
  else console.log("PGlite " + v + " confere com o node_modules");
  if (!/assets\/pgsim\.js/.test(fs.readFileSync(path.join(ASSETS, "site.js"), "utf8"))) {
    console.error("assets/site.js não carrega assets/pgsim.js quando a página tem .trypg");
    problemas++;
  } else console.log("assets/site.js carrega o motor nas páginas com .trypg");
  if (problemas) process.exit(1);
  console.log("motor do site confere com o do projeto.");
}

if (process.argv.includes("--gerar")) gerar();
else if (process.argv.includes("--checar")) checar();
else {
  console.error("uso: node tools/empacotar.js --gerar | --checar");
  process.exit(2);
}
