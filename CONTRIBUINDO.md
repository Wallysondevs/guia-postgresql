# CONTRIBUINDO — Guia PostgreSQL

Este arquivo é o contrato. Se a sua página cumprir o que está aqui, os testadores passam; se passar nos
testadores, ela entra no guia.

## 1. Toda página é uma aula (ou projeto, ou referência)

Arquivo `.html` **na raiz** do repositório, com o nome exato que está na `NIVEIS` (`assets/site.js`).

| item | aula | projeto (`projeto-*`) | referência (`ref-*`) |
|---|---|---|---|
| `<h2>` de conteúdo | 10, numerados `1.` … `10.` | 9 | 8 |
| `<h2>Resumo</h2>` | 1 (depois do exercício) | 1 | 1 |
| `dl.anatomy` | 1 | 2 | 1 |
| `pre.term` | 2 | 3 | 2 |
| `div.cenario` | 3 | 3 | **0** |
| `table.ref` (dentro de `.table-wrap`) | 2 | 3 | 4 |
| `div.mc` (`data-answer`) | 3 | 3 | **0** |
| `div.exercise` | 1 | 1 | **0** |
| `div.pager` | 2 (começo e fim) | 2 | 2 |
| `div.trypg` | 3 | 3 | 2 |
| `div.note` | 1 ("Você vai aprender") | 1 | 1 |
| palavras visíveis | 2.800 a 4.000 | 2.800 a 4.000 | 2.800 a 4.000 |

Além disso: `<!doctype html>`, `lang="pt-BR"`, `<title>` terminando em ` | Guia PostgreSQL`,
`<meta name="description">` de 100 a 180 caracteres, favicon `data:,`, `assets/style.css`, o script do
tema no `<head>`, `.layout > nav.sidebar#sidebar + main.main > .content` e `assets/site.js` antes de
`</body>` (não carregue `assets/pgsim.js` à mão: o `site.js` faz isso quando a página tem `.trypg`).

O modelo aprovado é **`primeiro-psql.html`**: copie a estrutura, o tom e a profundidade dele.

## 2. A caixa que roda o SQL

```html
<div class="trypg" data-goal="conta:select * from produtos=2;;texto:INSERT 0 1">
  <p class="try-task">Cadastre o pão de queijo e confira que agora são cinco produtos.</p>
  <pre class="sql">insert into produtos (nome, categoria, preco, estoque)
values ('Pão de queijo', 'padaria', 4.50, 30);</pre>
  <pre class="out">
</pre>
  <pre class="solucao">insert into produtos (nome, categoria, preco, estoque)
values ('Pão de queijo', 'padaria', 4.50, 30);</pre>
</div>
```

- `pre.sql` — **o editor** (o leitor edita e clica em Rodar). Escapar `<`, `>` e `&`.
- `pre.out` — **não escreva à mão**: `node tools/verificar-saidas.js --fix pagina.html` grava o que o
  motor devolve.
- `pre.solucao` — o código que cumpre a meta. É o que o botão "Ver solução" carrega.
- `data-goal` — a meta (tabela abaixo). O **código inicial tem de falhar** e a **solução tem de
  cumprir** a meta.
- `data-seed="vazio"` — começa com o banco sem tabelas (padrão: `loja`, o banco da padaria já semeado).
  Use quando a aula constrói o esquema do zero.

O banco padrão (`loja`) já vem com `clientes`, `produtos`, `pedidos` e `itens_pedido` e algumas linhas —
é o mesmo em todas as páginas, e cada Rodar começa do zero (nada vaza de uma caixa para outra).

### A meta (`data-goal`)

Passos separados por `;;`, na ordem. Todos precisam passar. Cada passo é conferido **rodando SQL no
próprio banco**, depois do script do leitor.

| passo | exemplo | confere |
|---|---|---|
| `texto:` | `texto:INSERT 0 1` | a saída contém o trecho |
| `erro:` | `erro:violates unique constraint` | a saída tem `ERROR` e a mensagem |
| `conta:` | `conta:select * from produtos where categoria = 'padaria'=2` | quantas linhas a consulta devolve |
| `valor:` | `valor:select count(*) from produtos=5` | o valor da primeira coluna da primeira linha |
| `existe:` | `existe:tabela:produtos`, `existe:coluna:produtos.preco`, `existe:indice:produtos_preco_idx`, `existe:constraint:produtos_pkey`, `existe:funcao:total_pedido`, `existe:view:vendas_do_dia` | o objeto existe no banco |

Regra de ouro: **a meta descreve o estado consertado**. A caixa começa quebrada (o `where` que não casa,
o tipo errado, o `join` que multiplica linhas) e o leitor arruma até a meta passar.

### Limites do motor (diga isso na aula quando for o caso)

O motor é o **PostgreSQL 19 de verdade** (PGlite, wasm). Ainda assim:

- Não há servidor de rede: `psql -h`, `pg_hba.conf`, replicação, `pg_dump` de verdade e conexões de fora
  **não** rodam. Fale deles como conceito e, quando precisar de saída, use `pre.term` dizendo que é
  transcrição de um servidor real.
- Extensões (`pg_stat_statements`, `postgis`…) não estão carregadas; `create extension` funciona só para
  as que vêm no pacote.
- `explain analyze` mostra o plano, mas o tempo é do wasm — não prometa número de produção.
- O painel baixa ~16 MB na primeira vez que o leitor clica em Rodar (fica no cache). Diga isso na aula 1
  e não repita em todas.
- `\d`, `\dt`, `\dn`, `\l` funcionam; outros metacomandos do psql (`\copy`, `\watch`, `\e`) não.

## 3. Estilo de escrita

- A **Ana** é a dona da padaria; o banco `loja` é o fio condutor de todas as aulas.
- Ideia antes do código: analogia longa (2–3 parágrafos), depois o SQL, depois a resposta real.
- Toda saída mostrada tem de ser **real**: ou veio do motor (caixa), ou é transcrição identificada.
- `pre.term` é texto cru: **nunca** use `<` dentro (use `&lt;` se precisar do caractere).
- `pre.file` (`data-file="esquema.sql"`) para arquivo grande que não é editável na caixa.
- Erros reais traduzidos: mostre a frase em inglês e diga o que fazer.
- Nada de "TODO", "PREENCHER", "lorem".

## 4. Privacidade

Só `ana@notebook`, `/home/ana`, `America/Sao_Paulo`, `loja.test` e `192.0.2.10` (documentação).
Nunca: nome real, `/home/<outra-pessoa>`, IP de VPS, MAC, SSID, hostname de nuvem.

## 5. O ciclo de trabalho (por página)

```bash
export PATH=/home/wallyson/.local/node22/bin:$PATH
cd /home/wallyson/guia-postgresql-novo
node tools/pg.js pagina.html                 # roda as caixas e mostra o painel
node tools/testar-missoes.js pagina.html     # contrato + metas (0 FALHA é o alvo)
node tools/verificar-saidas.js --fix pagina.html
node tools/verificar-saidas.js -q pagina.html
node tools/testar-navegador.js pagina.html   # cliques, 375 px, console
```

Não mexa em `assets/`, `tools/`, `index.html` nem em páginas de outros autores. **Nunca** use git.
