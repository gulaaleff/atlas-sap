/* Validação automática do Atlas SAP (sem dependências). Uso: node scripts/validate.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const errors = [];
const warnings = [];
const err = msg => errors.push(msg);
const warn = msg => warnings.push(msg);

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

/* 1. Carrega arquivos de conteúdo e UI em um contexto isolado */
const html = read('index.html');
const scriptMatches = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(m => m[1]);
if (!scriptMatches.length) err('index.html: nenhum <script src="..."> encontrado');

const ctx = { console };
vm.createContext(ctx);
for (const rel of scriptMatches) {
  if (rel === 'assets/app.js') continue; // depende do DOM
  if (!fs.existsSync(path.join(root, rel))) {
    err(`index.html: script não encontrado: ${rel}`);
    continue;
  }
  try {
    vm.runInContext(read(rel), ctx, { filename: rel });
  } catch (e) {
    err(`Erro de sintaxe/execução em ${rel}: ${e.message}`);
  }
}

/* 2. Versão sincronizada entre assets/i18n.js e sw.js */
const swSrc = read('sw.js');
const swVerMatch = swSrc.match(/const\s+VERSION\s*=\s*'([^']+)'/);
const currentVer = vm.runInContext('CURRENT_VER', ctx);
if (!swVerMatch) {
  err('sw.js: constante VERSION não encontrada');
} else if (swVerMatch[1] !== currentVer) {
  err(`Versão divergente: i18n.js CURRENT_VER="${currentVer}" vs sw.js VERSION="${swVerMatch[1]}"`);
}

/* 3. Lista CORE do sw.js x scripts do index.html x disco */
const coreMatch = swSrc.match(/const\s+CORE\s*=\s*\[([\s\S]*?)\];/);
if (!coreMatch) {
  err('sw.js: lista CORE não encontrada');
} else {
  const coreItems = [...coreMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const coreSet = new Set(coreItems.map(p => p.replace(/^\.\//, '')));

  for (const item of coreItems) {
    const clean = item.replace(/^\.\//, '');
    if (clean === '') continue;
    if (!fs.existsSync(path.join(root, clean))) {
      err(`sw.js CORE: arquivo não existe no disco: ${item}`);
    }
  }
  for (const s of scriptMatches) {
    if (!coreSet.has(s)) {
      err(`sw.js CORE: script de index.html ausente no cache offline: ${s}`);
    }
  }
}

/* 4. Paridade estrutural PT / EN / ES nos módulos */
const mods = vm.runInContext('OPEN_MODS', ctx);
const glossKeys = new Set(vm.runInContext('GLOSS.map(g => g.k)', ctx));
const cardIds = new Map();
const usedGloss = new Set();

for (const m of mods) {
  const ref = vm.runInContext(`MOD.${m}.pt`, ctx);
  for (const c of ref.CARDS) {
    if (cardIds.has(c.id)) err(`Card ID duplicado: "${c.id}" (${cardIds.get(c.id)} e ${m})`);
    cardIds.set(c.id, m);
  }
  for (const [chId, ks] of Object.entries(ref.TERMS || {})) {
    for (const k of ks) {
      if (!glossKeys.has(k)) err(`TERMS inválido em ${m}/${chId}: chave "${k}" não existe em GLOSS`);
      usedGloss.add(k);
    }
  }

  for (const l of ['en', 'es']) {
    const cur = vm.runInContext(`MOD.${m}.${l}`, ctx);
    if (!cur) {
      err(`Módulo ${m} ausente no idioma ${l}`);
      continue;
    }
    if (cur.CHAPTERS.length !== ref.CHAPTERS.length) {
      err(`${m}.${l}: quantidade de capítulos diferente (${cur.CHAPTERS.length} vs ${ref.CHAPTERS.length})`);
    } else {
      cur.CHAPTERS.forEach((c, i) => {
        const r = ref.CHAPTERS[i];
        if (c.id !== r.id) err(`${m}.${l}: chapter[${i}].id="${c.id}" != "${r.id}"`);
        if (c.acts.length !== r.acts.length) err(`${m}.${l}/${c.id}: qtd atividades diferente`);
        else c.acts.forEach((a, j) => {
          if (a.a !== r.acts[j].a) err(`${m}.${l}/${c.id} act[${j}]: índice de resposta ${a.a} != ${r.acts[j].a}`);
          if (a.o.length !== r.acts[j].o.length) err(`${m}.${l}/${c.id} act[${j}]: qtd opções diferente`);
        });
      });
    }
    if (cur.THEMES.length !== ref.THEMES.length) {
      err(`${m}.${l}: quantidade de temas diferente`);
    } else {
      cur.THEMES.forEach((th, i) => {
        const r = ref.THEMES[i];
        if (th.id !== r.id) err(`${m}.${l}: theme[${i}].id="${th.id}" != "${r.id}"`);
        if (th.qs.length !== r.qs.length) err(`${m}.${l}/${th.id}: qtd perguntas diferente`);
        else th.qs.forEach((q, j) => {
          if (q.a !== r.qs[j].a) err(`${m}.${l}/${th.id} q[${j}]: índice de resposta ${q.a} != ${r.qs[j].a}`);
          if (q.o.length !== r.qs[j].o.length) err(`${m}.${l}/${th.id} q[${j}]: qtd opções diferente`);
        });
      });
    }
    if (cur.CARDS.length !== ref.CARDS.length) err(`${m}.${l}: quantidade de cartões diferente`);
    else cur.CARDS.forEach((c, i) => {
      if (c.id !== ref.CARDS[i].id) err(`${m}.${l}: card[${i}].id="${c.id}" != "${ref.CARDS[i].id}"`);
    });
    if (cur.INTEG.length !== ref.INTEG.length) err(`${m}.${l}: quantidade de integrações diferente`);
    if (cur.CHALLENGE.o.length !== ref.CHALLENGE.o.length) {
      err(`${m}.${l}: quantidade de opções do desafio diferente`);
    } else {
      cur.CHALLENGE.o.forEach((o, i) => {
        if (o.s !== ref.CHALLENGE.o[i].s) err(`${m}.${l} challenge[${i}]: pontuação ${o.s} != ${ref.CHALLENGE.o[i].s}`);
      });
    }
    if ((cur.ORDER || []).length !== (ref.ORDER || []).length) err(`${m}.${l}: ORDER com tamanho diferente`);
  }
}

const unusedGloss = [...glossKeys].filter(k => !usedGloss.has(k));
if (unusedGloss.length) {
  warn(`${unusedGloss.length} termo(s) em GLOSS não vinculados a nenhum capítulo: ${unusedGloss.join(', ')}`);
}

/* 5. Paridade e chaves duplicadas em UI (PT / EN / ES) */
const uiKeysPt = new Set(vm.runInContext('Object.keys(UI.pt)', ctx));
for (const l of ['en', 'es']) {
  const keys = new Set(vm.runInContext(`Object.keys(UI.${l})`, ctx));
  for (const k of uiKeysPt) if (!keys.has(k)) err(`UI.${l}: chave ausente "${k}"`);
  for (const k of keys) if (!uiKeysPt.has(k)) err(`UI.${l}: chave extra "${k}"`);
}

const i18nSrc = read('assets/i18n.js');
for (const l of ['pt', 'en', 'es']) {
  const re = new RegExp(`^${l}:\\{([\\s\\S]*?)\\n\\s*[^\\n]*\\}(?:,|\\s*\\n\\};)`, 'm');
  const m = i18nSrc.match(re);
  if (!m) continue;
  const seen = new Set();
  for (const km of m[1].matchAll(/(?:^|[,\n]\s*)([a-z][a-z0-9_]*)\s*:/g)) {
    if (seen.has(km[1])) err(`UI.${l}: chave duplicada "${km[1]}"`);
    seen.add(km[1]);
  }
}

/* 6. Resultado */
if (warnings.length) {
  console.log('Avisos:');
  for (const w of warnings) console.log('  - ' + w);
}
if (errors.length) {
  console.error('Erros encontrados:');
  for (const e of errors) console.error('  ✗ ' + e);
  process.exit(1);
}
console.log(`OK · v${currentVer} · ${mods.length} módulos · ${cardIds.size} cartões · ${glossKeys.size} termos · ${uiKeysPt.size} chaves de UI`);
