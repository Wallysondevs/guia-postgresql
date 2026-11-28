/* pgsim.js — o painel das caixas do Guia PostgreSQL.
 *
 * Não é simulador: é o PostgreSQL 19 de verdade (PGlite, compilado para wasm) rodando no navegador do
 * leitor. O mesmo módulo roda no Node, e é ele que grava os `pre.out` e confere as metas. Por isso a
 * saída que a página mostra é, por construção, a saída do banco.
 *
 * O que este arquivo faz é o papel do psql: divide o script em comandos, executa um por um, formata o
 * resultado como o terminal formata (tabela alinhada, "(2 rows)", "INSERT 0 2") e escreve o erro com
 * ERROR/DETAIL/HINT e o caret da linha.
 */

export const VERSAO = "PostgreSQL 19.0";

/* log de diagnóstico: só quando o testador pede, e nunca no Node (que não tem window) */
function depurar(...partes) {
  if (typeof window !== "undefined" && window.__PGDEBUG) console.log("[pg]", ...partes);
}
export const FUSO = "America/Sao_Paulo";

/* ------------------------------------------------------------------ sementes */
/* banco padrão do guia: a padaria da Ana */
export const SEEDS = {
  vazio: [],
  loja: [
    `create table clientes (
  id serial primary key,
  nome text not null,
  email text unique,
  cidade text,
  criado_em timestamptz not null default now()
)`,
    `create table produtos (
  id serial primary key,
  nome text not null,
  categoria text not null,
  preco numeric(8,2) not null check (preco > 0),
  estoque int not null default 0
)`,
    `create table pedidos (
  id serial primary key,
  cliente_id int not null references clientes (id),
  feito_em timestamptz not null default now(),
  status text not null default 'aberto' check (status in ('aberto', 'pago', 'entregue', 'cancelado')),
  total numeric(10,2) not null default 0
)`,
    `create table itens_pedido (
  pedido_id int not null references pedidos (id) on delete cascade,
  produto_id int not null references produtos (id),
  quantidade int not null check (quantidade > 0),
  preco_unitario numeric(8,2) not null,
  primary key (pedido_id, produto_id)
)`,
    `insert into clientes (nome, email, cidade) values
  ('Ana', 'ana@loja.test', 'São Paulo'),
  ('Bia', 'bia@loja.test', 'Campinas'),
  ('Caio', 'caio@loja.test', 'São Paulo')`,
    `insert into produtos (nome, categoria, preco, estoque) values
  ('Pão francês', 'padaria', 0.90, 200),
  ('Café coado', 'bebidas', 6.00, 80),
  ('Bolo de fubá', 'padaria', 18.50, 12),
  ('Suco de laranja', 'bebidas', 9.90, 40)`,
    `insert into pedidos (cliente_id, feito_em, status, total) values
  (1, '2026-11-20 09:15:00-03', 'entregue', 24.90),
  (1, '2026-11-22 15:40:00-03', 'pago', 12.00),
  (2, '2026-11-23 08:05:00-03', 'entregue', 37.00),
  (3, '2026-11-25 11:30:00-03', 'aberto', 9.90)`,
    `insert into itens_pedido (pedido_id, produto_id, quantidade, preco_unitario) values
  (1, 1, 10, 0.90),
  (1, 4, 1, 9.90),
  (1, 3, 1, 18.50),
  (2, 2, 2, 6.00),
  (3, 3, 2, 18.50),
  (4, 4, 1, 9.90)`,
  ],
};

/* --------------------------------------------------------------- o banco wasm */
let moduloPglite = null;
let banco = null;
let sementeAtual = null;

async function carregarModulo() {
  if (!moduloPglite) {
    depurar("importando o módulo");
    moduloPglite = await import("./pglite/index.js");
    depurar("módulo importado");
  }
  return moduloPglite;
}

async function abrirBanco() {
  if (banco) return banco;
  const { PGlite } = await carregarModulo();
  depurar("criando o banco");
  banco = await PGlite.create();
  depurar("banco criado");
  await banco.exec("set time zone '" + FUSO + "'");
  return banco;
}

async function aplicarSemente(nome) {
  const db = await abrirBanco();
  if (sementeAtual === nome) return db;
  await db.exec("drop schema if exists public cascade; create schema public;");
  await db.exec("set time zone '" + FUSO + "'");
  const passos = SEEDS[nome] || SEEDS.vazio;
  for (const passo of passos) await db.exec(passo);
  sementeAtual = nome;
  return db;
}

/* diagnóstico para os testadores (não aparece para o leitor) */
export function diagnostico() {
  return { banco: !!banco, semente: sementeAtual, pendencias: null };
}

export async function fecharBanco() {
  if (banco) await banco.close();
  banco = null;
  sementeAtual = null;
}

/* ---------------------------------------------------------------- o divisor */
/* psql manda um comando por vez; o ponto e vírgula só conta fora de aspas,
   de identificador entre aspas duplas, de comentário e de $$corpo$$. */
export function dividir(texto) {
  const partes = [];
  let atual = "";
  let i = 0;
  let tipo = null; /* ' simples, " dupla, $ dollar, -- linha, /* bloco */
  while (i < texto.length) {
    const c = texto[i];
    const par = texto.slice(i, i + 2);
    if (tipo === null) {
      if (par === "--") { tipo = "--"; atual += par; i += 2; continue; }
      if (par === "/*") { tipo = "/*"; atual += par; i += 2; continue; }
      if (c === "'") { tipo = "'"; atual += c; i++; continue; }
      if (c === '"') { tipo = '"'; atual += c; i++; continue; }
      if (c === "$") {
        const m = /^\$[A-Za-z_]*\$/.exec(texto.slice(i));
        if (m) { tipo = m[0]; atual += m[0]; i += m[0].length; continue; }
      }
      if (c === ";") { partes.push(atual); atual = ""; i++; continue; }
      atual += c; i++; continue;
    }
    if (tipo === "--") {
      atual += c; i++;
      if (c === "\n") tipo = null;
      continue;
    }
    if (tipo === "/*") {
      atual += c; i++;
      if (par === "*/") { atual += "/"; i++; tipo = null; }
      continue;
    }
    if (tipo === "'") {
      atual += c; i++;
      if (c === "'" && texto[i] === "'") { atual += "'"; i++; continue; }
      if (c === "'") tipo = null;
      continue;
    }
    if (tipo === '"') {
      atual += c; i++;
      if (c === '"') tipo = null;
      continue;
    }
    /* dollar quote */
    if (texto.startsWith(tipo, i)) { atual += tipo; i += tipo.length; tipo = null; continue; }
    atual += c; i++;
  }
  if (atual.trim()) partes.push(atual);
  /* metacomando do psql (\dt, \d tabela, \x…) é um comando sozinho, sem ponto e vírgula */
  const saida = [];
  for (const parte of partes) {
    let acumulado = [];
    const despejar = () => {
      const texto = acumulado.join("\n").trim();
      if (texto) saida.push(texto);
      acumulado = [];
    };
    for (const linha of parte.split("\n")) {
      if (/^\s*\\/.test(linha)) {
        despejar();
        saida.push(linha.trim());
      } else if (linha.trim() || acumulado.length) {
        acumulado.push(linha);
      }
    }
    despejar();
  }
  return saida;
}

/* tira comentário do começo para saber o verbo */
function verboDe(sql) {
  const sem = sql
    .replace(/^\s*(--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)+/g, "")
    .trim();
  const m = /^([A-Za-z]+)/.exec(sem);
  return m ? m[1].toUpperCase() : "";
}

/* quantas linhas o comando declara ter mexido */
const TAGS = {
  CREATE: "CREATE", INSERT: "INSERT", UPDATE: "UPDATE", DELETE: "DELETE", DROP: "DROP",
  ALTER: "ALTER", TRUNCATE: "TRUNCATE", BEGIN: "BEGIN", START: "START", COMMIT: "COMMIT",
  ROLLBACK: "ROLLBACK", SAVEPOINT: "SAVEPOINT", SET: "SET", RESET: "RESET", SHOW: "SHOW",
  GRANT: "GRANT", REVOKE: "REVOKE", VACUUM: "VACUUM", ANALYZE: "ANALYZE", COPY: "COPY",
  COMMENT: "COMMENT", EXPLAIN: "EXPLAIN", DECLARE: "DECLARE", FETCH: "FETCH", CLOSE: "CLOSE",
  LISTEN: "LISTEN", NOTIFY: "NOTIFY", DISCARD: "DISCARD", CREATEINDEX: "CREATE INDEX",
};

function etiqueta(sql, res) {
  const verbo = verboDe(sql);
  const afe = res && typeof res.affectedRows === "number" ? res.affectedRows : 0;
  if (res && res.command && /^[A-Z ]+$/.test(res.command)) {
    const cmd = res.command;
    if (cmd === "INSERT") return "INSERT 0 " + afe;
    if (cmd === "UPDATE" || cmd === "DELETE" || cmd === "SELECT" || cmd === "MOVE" || cmd === "FETCH") return cmd + " " + afe;
    if (cmd === "CREATE") return /create\s+(unique\s+)?index/i.test(sql) ? "CREATE INDEX" : "CREATE TABLE".replace("TABLE", "TABLE");
    return cmd;
  }
  if (verbo === "CREATE") {
    if (/^\s*create\s+(unique\s+)?index/i.test(sql)) return "CREATE INDEX";
    if (/^\s*create\s+schema/i.test(sql)) return "CREATE SCHEMA";
    if (/^\s*create\s+view/i.test(sql)) return "CREATE VIEW";
    if (/^\s*create\s+materialized\s+view/i.test(sql)) return "CREATE MATERIALIZED VIEW";
    if (/^\s*create\s+function/i.test(sql)) return "CREATE FUNCTION";
    if (/^\s*create\s+trigger/i.test(sql)) return "CREATE TRIGGER";
    if (/^\s*create\s+sequence/i.test(sql)) return "CREATE SEQUENCE";
    if (/^\s*create\s+extension/i.test(sql)) return "CREATE EXTENSION";
    if (/^\s*create\s+database/i.test(sql)) return "CREATE DATABASE";
    return "CREATE TABLE";
  }
  if (verbo === "INSERT") return "INSERT 0 " + afe;
  if (verbo === "UPDATE") return "UPDATE " + afe;
  if (verbo === "DELETE") return "DELETE " + afe;
  if (verbo === "ALTER") return /^\s*alter\s+table/i.test(sql) ? "ALTER TABLE" : "ALTER " + verbo;
  if (verbo === "DROP") return /^\s*drop\s+table/i.test(sql) ? "DROP TABLE" : "DROP";
  if (verbo === "TRUNCATE") return "TRUNCATE TABLE";
  if (verbo === "GRANT" || verbo === "REVOKE" || verbo === "COMMENT") return verbo;
  return TAGS[verbo] || verbo || "OK";
}

/* ------------------------------------------------------------ tipo → texto do psql */
const NUMERICOS = new Set([20, 21, 23, 26, 700, 701, 1700, 790, 1780]);
const OID = {
  bool: 16, bytea: 17, int8: 20, int2: 21, int4: 23, text: 25, oid: 26, json: 114,
  float4: 700, float8: 701, date: 1082, time: 1083, timestamp: 1114, timestamptz: 1184,
  numeric: 1700, uuid: 2950, jsonb: 3802, interval: 1186, inet: 869,
};

function doisDig(n) { return String(n).padStart(2, "0"); }

function formatarDataHora(iso, comFuso, fusoForcado) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const zona = fusoForcado || FUSO;
  const opcoes = { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false };
  const partes = new Intl.DateTimeFormat("en-CA", opcoes).formatToParts(d);
  const pegar = (t) => (partes.find((p) => p.type === t) || {}).value || "00";
  const base = pegar("year") + "-" + pegar("month") + "-" + pegar("day") + " " + pegar("hour") + ":" + pegar("minute") + ":" + pegar("second");
  if (!comFuso) return base;
  const off = new Intl.DateTimeFormat("en-US", { timeZone: zona, timeZoneName: "longOffset" }).formatToParts(d).find((p) => p.type === "timeZoneName").value;
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(off);
  return base + (m ? m[1] + m[2] + (m[3] === "00" ? "" : ":" + m[3]) : "+00");
}

export function formatarValor(v, oid) {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    const iso = v.toISOString();
    if (oid === OID.date) return iso.slice(0, 10);
    if (oid === OID.timestamptz) return formatarDataHora(iso, true);
    /* timestamp sem fuso: o PGlite guarda a hora de parede nos campos UTC */
    return formatarDataHora(iso, false, "UTC");
  }
  if (oid === OID.bool) return v ? "t" : "f";
  if (oid === OID.timestamptz) return typeof v === "string" ? formatarDataHora(v, true) : String(v);
  if (oid === OID.timestamp) return typeof v === "string" ? formatarDataHora(v, false) : String(v);
  if (oid === OID.json || oid === OID.jsonb) return typeof v === "string" ? v : JSON.stringify(v);
  if (v instanceof Uint8Array) return "\\x" + Array.from(v).map((b) => b.toString(16).padStart(2, "0")).join("");
  if (Array.isArray(v)) {
    return "{" + v.map((x) => {
      if (x === null) return "NULL";
      const t = String(x);
      return /[",{}\\\s]/.test(t) ? '"' + t.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"' : t;
    }).join(",") + "}";
  }
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/* tabela alinhada, do jeito que o psql escreve */
export function tabelaResultado(campos, linhas) {
  if (!campos.length) return "";
  const cols = campos.map((f) => ({ nome: f.name, oid: f.dataTypeID, num: NUMERICOS.has(f.dataTypeID) }));
  const celulas = linhas.map((l) => cols.map((c) => formatarValor(l[c.nome], c.oid)));
  const larg = cols.map((c, i) => Math.max(c.nome.length, ...celulas.map((l) => l[i].length), 1));
  const linha = (vals) => cols.map((c, i) => (c.num ? String(vals[i]).padStart(larg[i]) : String(vals[i]).padEnd(larg[i]))).join(" | ").replace(/\s+$/, "");
  const sep = cols.map((c, i) => "-".repeat(larg[i])).join("-+-");
  const saida = [linha(cols.map((c) => c.nome)), sep, ...celulas.map(linha)];
  const n = linhas.length;
  saida.push("(" + n + (n === 1 ? " row)" : " rows)"));
  return saida.join("\n");
}

/* erro com a mesma cara do psql: ERROR, DETAIL, HINT e o caret */
export function formatarErro(e, sql) {
  const msg = String((e && e.message) || e).replace(/^error:\s*/i, "");
  const linhas = ["ERROR:  " + msg];
  if (e && e.detail) linhas.push("DETAIL:  " + String(e.detail).replace(/\s+/g, " ").trim());
  if (e && e.hint) linhas.push("HINT:  " + String(e.hint).replace(/\s+/g, " ").trim());
  const pos = e && Number(e.position);
  if (pos && sql) {
    const antes = sql.slice(0, pos - 1);
    const linha = antes.split("\n").length;
    const inicioLinha = antes.lastIndexOf("\n") + 1;
    const coluna = pos - inicioLinha - 1;
    const textoLinha = sql.split("\n")[linha - 1] || sql;
    if (textoLinha.length <= 78) {
      linhas.push("LINE " + linha + ": " + textoLinha);
      linhas.push(" ".repeat(("LINE " + linha + ": ").length + Math.max(0, coluna)) + "^");
    }
  }
  return linhas.join("\n");
}

/* ------------------------------------------------------------------- metas */
/* data-goal="linhas:select count(*) from produtos=4;;valor:select nome from produtos where id=1=Pão francês" */
export function dividirMeta(meta) {
  return String(meta || "").split(";;").map((p) => p.trim()).filter(Boolean);
}

export function validarPasso(passo) {
  const i = passo.indexOf(":");
  if (i < 0) return 'passo "' + passo + '": falta o tipo (texto:, erro:, conta:, valor:, existe:)';
  const tipo = passo.slice(0, i);
  const resto = passo.slice(i + 1);
  if (tipo === "texto" || tipo === "erro") return resto ? "" : 'passo "' + tipo + ':" sem texto';
  if (tipo === "conta" || tipo === "valor") {
    const j = resto.lastIndexOf("=");
    if (j < 0) return 'passo "' + passo + '": falta o "=valor" no fim';
    if (!resto.slice(0, j).trim()) return 'passo "' + passo + '": falta a consulta SQL';
    if (tipo === "conta" && !/^\d+$/.test(resto.slice(j + 1).trim())) return 'passo "' + passo + '": o número de linhas tem de ser inteiro';
    return "";
  }
  if (tipo === "existe") {
    const m = /^(tabela|coluna|indice|constraint|funcao|schema|view):(.+)$/.exec(resto);
    return m ? "" : 'passo "existe:" precisa de tabela:/coluna:/indice:/constraint:/funcao:/schema:/view: e o nome';
  }
  return 'tipo de passo desconhecido: "' + tipo + '" (use texto, erro, linhas, valor ou existe)';
}

export function validarMeta(meta) {
  if (meta === undefined || meta === null) return ["falta data-goal"];
  const passos = dividirMeta(meta);
  if (!passos.length) return ["data-goal vazio"];
  return passos.map(validarPasso).filter(Boolean);
}

async function umValor(db, sql) {
  const r = await db.query(sql);
  if (!r.rows.length) return null;
  const campo = r.fields[0];
  return formatarValor(r.rows[0][campo.name], campo.dataTypeID);
}

async function conferePasso(db, passo, saida) {
  const i = passo.indexOf(":");
  const tipo = passo.slice(0, i);
  const resto = passo.slice(i + 1);
  if (tipo === "texto") return saida.indexOf(resto) >= 0 ? "" : 'não apareceu "' + resto + '" na saída';
  if (tipo === "erro") {
    if (!/^ERROR:/m.test(saida)) return "a saída não trouxe ERROR (o comando passou)";
    return saida.indexOf(resto) >= 0 ? "" : 'o erro não foi "' + resto + '"';
  }
  if (tipo === "conta") {
    const j = resto.lastIndexOf("=");
    const sql = resto.slice(0, j);
    const esperado = Number(resto.slice(j + 1));
    try {
      const r = await db.query(sql);
      return r.rows.length === esperado ? "" : "a consulta devolveu " + r.rows.length + " linha(s), a meta pede " + esperado;
    } catch (e) {
      return "a consulta da meta falhou: " + String(e.message || e).split("\n")[0];
    }
  }
  if (tipo === "valor") {
    const j = resto.lastIndexOf("=");
    const sql = resto.slice(0, j);
    const esperado = resto.slice(j + 1).trim();
    try {
      const v = await umValor(db, sql);
      if (v === null) return "a consulta da meta não devolveu linha";
      return String(v) === esperado ? "" : 'o valor é "' + v + '", a meta pede "' + esperado + '"';
    } catch (e) {
      return "a consulta da meta falhou: " + String(e.message || e).split("\n")[0];
    }
  }
  if (tipo === "existe") {
    const m = /^(tabela|coluna|indice|constraint|funcao|schema|view):(.+)$/.exec(resto);
    if (!m) return "passo existe: inválido";
    const [, que, nome] = m;
    const consultas = {
      tabela: ["select 1 from information_schema.tables where table_schema = 'public' and table_name = $1", nome.replace(/^public\./, "")],
      view: ["select 1 from information_schema.views where table_schema = 'public' and table_name = $1", nome.replace(/^public\./, "")],
      schema: ["select 1 from information_schema.schemata where schema_name = $1", nome],
      funcao: ["select 1 from pg_proc where proname = $1", nome.replace(/\(.*$/, "")],
      indice: ["select 1 from pg_indexes where schemaname = 'public' and indexname = $1", nome],
      constraint: ["select 1 from pg_constraint where conname = $1", nome],
      coluna: ["select 1 from information_schema.columns where table_name = $1 and column_name = $2", nome.split(".")[0], nome.split(".")[1]],
    };
    const [sql, ...params] = consultas[que];
    const r = await db.query(sql, params);
    return r.rows.length ? "" : que + " " + nome + " não existe";
  }
  return "tipo de passo desconhecido: " + tipo;
}

/* --------------------------------------------------------------- execução */
export async function executar(codigo, extras) {
  const opts = extras || {};
  const db = await abrirBanco();
  /* uma caixa nunca herda transação, papel nem configuração da rodada anterior:
     sem isto, um `set enable_seqscan = off` de uma página mudava o plano da seguinte */
  try { await db.exec("rollback"); } catch (e) { /* não havia transação aberta */ }
  try { await db.exec("reset all"); } catch (e) { /* nada a resetar */ }
  try { await db.exec("reset role"); } catch (e) { /* nenhum papel assumido */ }
  sementeAtual = null;
  await aplicarSemente(opts.seed || "loja");
  const comandos = dividir(codigo);
  const saida = [];
  let ultimoErro = null;
  for (const cmd of comandos) {
    /* metacomandos do psql que as aulas usam */
    const meta = /^\\([a-z?]+)\s*(.*)$/.exec(cmd);
    if (meta) {
      saida.push(await metacomando(db, meta[1], meta[2]));
      continue;
    }
    try {
      const res = await db.exec(cmd);
      const r = Array.isArray(res) ? res[res.length - 1] : res;
      const devolveLinhas = r && r.fields && r.fields.length > 0;
      const pedacos = [];
      if (devolveLinhas) pedacos.push(tabelaResultado(r.fields, r.rows || []));
      else pedacos.push(etiqueta(cmd, r || {}));
      saida.push(pedacos.filter(Boolean).join("\n"));
      ultimoErro = null;
    } catch (e) {
      saida.push(formatarErro(e, cmd));
      ultimoErro = e;
    }
  }
  return { saida: saida.join("\n"), erro: ultimoErro, db, comandos };
}

async function metacomando(db, nome, arg) {
  const q = async (sql, params) => (await db.query(sql, params)).rows;
  try {
    if (nome === "dt") {
      const linhas = await q("select table_schema as \"Schema\", table_name as \"Name\", table_type as \"Type\" from information_schema.tables where table_schema not in ('pg_catalog','information_schema') order by 1,2");
      return tabelaResultado([{ name: "Schema", dataTypeID: 25 }, { name: "Name", dataTypeID: 25 }, { name: "Type", dataTypeID: 25 }], linhas);
    }
    if (nome === "l") {
      const linhas = await q("select datname as \"Name\", pg_get_userbyid(datdba) as \"Owner\" from pg_database order by 1");
      return tabelaResultado([{ name: "Name", dataTypeID: 25 }, { name: "Owner", dataTypeID: 25 }], linhas);
    }
    if (nome === "d" && !arg) {
      const linhas = await q("select table_schema as \"Schema\", table_name as \"Name\", table_type as \"Type\" from information_schema.tables where table_schema = 'public' order by 2");
      return tabelaResultado([{ name: "Schema", dataTypeID: 25 }, { name: "Name", dataTypeID: 25 }, { name: "Type", dataTypeID: 25 }], linhas);
    }
    if (nome === "d") {
      const tabela = arg.trim().replace(/^public\./, "");
      const cols = await q(
        "select column_name as \"Column\", data_type as \"Type\", is_nullable as \"Nullable\", coalesce(column_default,'') as \"Default\" from information_schema.columns where table_name = $1 order by ordinal_position",
        [tabela]
      );
      if (!cols.length) return "Did not find any relation named \"" + tabela + "\".";
      const cab = [{ name: "Column", dataTypeID: 25 }, { name: "Type", dataTypeID: 25 }, { name: "Nullable", dataTypeID: 25 }, { name: "Default", dataTypeID: 25 }];
      const idx = await q("select indexname as i from pg_indexes where tablename = $1 order by 1", [tabela]);
      const cons = await q("select conname as c, pg_get_constraintdef(oid) as d from pg_constraint where conrelid = $1::regclass and contype <> 'n' order by conname", [tabela]).catch(() => []);
      const partes = ["Table \"public." + tabela + "\"", tabelaResultado(cab, cols)];
      if (idx.length) partes.push("Indexes:\n" + idx.map((x) => '    "' + x.i + '"').join("\n"));
      if (cons.length) partes.push("Constraints:\n" + cons.map((x) => "    " + x.c + " " + x.d).join("\n"));
      return partes.join("\n");
    }
    if (nome === "dn") {
      const linhas = await q("select schema_name as \"Name\" from information_schema.schemata order by 1");
      return tabelaResultado([{ name: "Name", dataTypeID: 25 }], linhas);
    }
    if (nome === "x" || nome === "?" || nome === "h") return "\\d, \\dt, \\dn, \\l — os atalhos de consulta do psql";
    return "invalid command \\" + nome + "\nTry \\? for help.";
  } catch (e) {
    return formatarErro(e, "");
  }
}

/* uma rodada por vez: o banco é único, e duas rodadas ao mesmo tempo corromperiam a semente */
let fila = Promise.resolve();

export async function rodar(codigo, extras) {
  const minhaVez = fila.then(() => executar(codigo, extras));
  fila = minhaVez.then(() => undefined, () => undefined);
  const r = await minhaVez;
  const meta = (extras && extras.meta) || "";
  let ok = true;
  let motivo = "";
  if (meta) {
    const passos = dividirMeta(meta);
    for (const passo of passos) {
      const falha = await conferePasso(r.db, passo, r.saida);
      if (falha) { ok = false; motivo = falha; break; }
    }
  }
  return { saida: r.saida, ok, motivo, db: r.db, erro: r.erro };
}

/* ------------------------------------------------------------------- a caixa */
function el(nome, attrs, texto) {
  const e = document.createElement(nome);
  Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v));
  if (texto !== undefined) e.textContent = texto;
  return e;
}

function montarCaixa(caixa) {
  if (caixa.getAttribute("data-pronto") === "1") return;
  caixa.setAttribute("data-pronto", "1");

  const fonte = caixa.querySelector("pre.sql");
  const alvo = caixa.querySelector("pre.out");
  const solucao = caixa.querySelector("pre.solucao");
  if (!fonte || !alvo) return;

  const meta = caixa.getAttribute("data-goal") || "";
  const seed = caixa.getAttribute("data-seed") || "loja";

  const original = fonte.textContent;
  fonte.setAttribute("contenteditable", "true");
  fonte.setAttribute("spellcheck", "false");
  fonte.setAttribute("role", "textbox");
  fonte.setAttribute("aria-label", "SQL");

  const nome = el("p", { class: "try-nome" }, "psql · ana@notebook · banco loja");
  const barra = el("div", { class: "try-bar" });
  barra.innerHTML =
    '<button type="button" class="try-rodar">Rodar</button>' +
    '<button type="button" class="try-verificar secondary">Verificar</button>' +
    '<button type="button" class="try-solucao secondary">Ver solução</button>' +
    '<button type="button" class="try-restaurar secondary">Restaurar</button>' +
    '<span class="try-largura">' + VERSAO + "</span>";
  const status = el("p", { class: "try-status", "aria-live": "polite" });

  caixa.insertBefore(nome, fonte);
  caixa.insertBefore(barra, alvo);
  caixa.appendChild(status);

  function codigo() {
    return fonte.textContent.replace(/\u00a0/g, " ").replace(/\s+$/, "");
  }
  function pintar(texto, erro) {
    alvo.innerHTML = "";
    const s = document.createElement("span");
    s.textContent = texto;
    if (erro) s.className = "m-err";
    alvo.appendChild(s);
  }
  let emAndamento = null, codigoEmAndamento = null;
  async function rodarAgora() {
    const texto = codigo();
    if (emAndamento) {
      /* a rodada em curso é do mesmo código? então é só esperar por ela. Se o editor mudou
         (Ver solução, por exemplo), espera a atual terminar e roda de novo com o texto novo. */
      if (codigoEmAndamento === texto) return emAndamento;
      try { await emAndamento; } catch (e) { /* a rodada anterior falhou; a nova tenta de novo */ }
    }
    codigoEmAndamento = texto;
    depurar("rodada começou", JSON.stringify(texto.slice(0, 24)));
    status.className = "try-status";
    status.textContent = "rodando…";
    emAndamento = (async () => {
      try {
        const primeira = !banco;
        if (primeira) status.textContent = "carregando o PostgreSQL de verdade (16 MB, uma vez; depois fica no cache)…";
        const r = await rodar(codigo(), { meta, seed });
        depurar("rodada terminou", JSON.stringify(String(r.saida).slice(0, 24)));
        pintar(r.saida, /^ERROR:/m.test(r.saida));
        status.textContent = "";
        return r;
      } catch (e) {
        depurar("rodada FALHOU", String(e && e.message || e).slice(0, 120));
        pintar("ERROR:  " + String(e.message || e), true);
        return { ok: false, motivo: String(e.message || e) };
      } finally {
        emAndamento = null;
      }
    })();
    return emAndamento;
  }

  barra.querySelector(".try-rodar").addEventListener("click", () => { rodarAgora(); });
  barra.querySelector(".try-verificar").addEventListener("click", async () => {
    const r = await rodarAgora();
    if (!r) return;
    if (r.ok) {
      status.className = "try-status ok";
      status.textContent = "isso: o banco ficou como a missão pede.";
    } else {
      status.className = "try-status falhou";
      status.textContent = "ainda não: " + r.motivo;
    }
  });
  barra.querySelector(".try-solucao").addEventListener("click", async () => {
    if (!solucao) return;
    fonte.textContent = solucao.textContent.replace(/^\n/, "");
    await rodarAgora();
    status.className = "try-status";
    status.textContent = "";
  });
  barra.querySelector(".try-restaurar").addEventListener("click", () => {
    fonte.textContent = original;
    alvo.innerHTML = "";
    alvo.appendChild(el("span", { class: "m-vazio" }, "(clique em Rodar para executar)"));
    status.className = "try-status";
    status.textContent = "";
  });
}

export function iniciar() {
  document.querySelectorAll(".trypg").forEach(montarCaixa);
  window.__pgPronto = true;
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
}
