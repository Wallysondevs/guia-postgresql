#!/usr/bin/env node
/* pg.js — o CLI dos autores: roda o SQL de cada caixa no PostgreSQL de verdade e mostra o painel
 * (o que o psql responderia) ou o resultado da meta.
 *
 *   node tools/pg.js pagina.html                      # todas as caixas pre.sql da página
 *   node tools/pg.js pagina.html --meta "valor:select count(*) from produtos=4"
 *   node tools/pg.js --sql "select * from produtos" --seed loja
 *   node tools/pg.js --sql "select * from nada" --meta "erro:does not exist"
 *   --json
 *
 * Sai com 1 quando a meta não é cumprida.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { abrir } = require("./compilar");
const N = require("./nucleo");

const args = process.argv.slice(2);
const valor = (nome, padrao) => {
  const i = args.indexOf(nome);
  return i === -1 ? padrao : args[i + 1];
};
const opcoes = {
  meta: valor("--meta", ""),
  sql: valor("--sql", null),
  seed: valor("--seed", "loja"),
  json: args.includes("--json")
};
const arquivos = args.filter((a) => !a.startsWith("--") && !["--meta", "--sql", "--seed"].includes(args[args.indexOf(a) - 1]));

function lerTrechos(arquivo) {
  const html = fs.readFileSync(arquivo, "utf8");
  const src = N.prepararHtml(html);
  const tags = N.varrer(src);
  const caixas = N.listar(tags, "div", (at) => N.temClasse(at, "trypg"));
  const caixaDe = (el) => caixas.find((c) => N.dentroDe(c, el.ini)) || null;
  return N.listar(tags, "pre", (at) => N.temClasse(at, "sql")).map((b, i) => {
    const cx = caixaDe(b);
    const at = (cx && cx.at) || {};
    return {
      nome: path.basename(arquivo) + " #" + (i + 1),
      codigo: N.decodificarEntidades(src.slice(b.fimTag, b.fimEl ?? src.length)).replace(/^\n/, "").replace(/\s+$/, ""),
      seed: b.at["data-seed"] || at["data-seed"] || opcoes.seed,
      meta: at["data-goal"] || ""
    };
  });
}

(async () => {
  const trechos = opcoes.sql
    ? [{ nome: "trecho", codigo: opcoes.sql, seed: opcoes.seed, meta: "" }]
    : arquivos.flatMap(lerTrechos);
  if (!trechos.length) {
    console.error('uso: node tools/pg.js pagina.html [--meta "valor:select count(*) from produtos=4"]');
    console.error('      node tools/pg.js --sql "select * from produtos" [--seed loja]');
    process.exit(2);
  }
  const nav = await abrir();
  let falhas = 0;
  for (const t of trechos) {
    const meta = opcoes.meta || t.meta;
    const extras = { seed: t.seed };
    if (meta) {
      const r = await nav.avaliar(t.codigo, meta, 0, "sql", extras);
      if (opcoes.json) console.log(JSON.stringify({ trecho: t.nome, ...r }, null, 1));
      else {
        console.log("== " + t.nome + ": " + (r.ok ? "meta cumprida" : "meta NÃO cumprida — " + r.motivo));
        console.log(r.saida);
      }
      if (!r.ok) falhas++;
      continue;
    }
    const r = await nav.rodar(t.codigo, "sql", extras);
    console.log("== " + t.nome);
    console.log(r || "(nada)");
  }
  await nav.fechar();
  process.exit(falhas ? 1 : 0);
})();
