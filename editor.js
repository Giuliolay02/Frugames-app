"use strict";
/* =====================================================================
   FRUGAMES — EDITOR DEI QUIZ ("Scrivi i quiz")
   Per ogni gioco, nella sua cartella (quiz/<gioco>/ o test/<gioco>/):
   - _editor/sfuse.json      le domande sfuse (idee da validare); ognuna ricorda dove è stata usata
   - _editor/bozze/*.json    le bozze (Jeopardy, Categorie, Logic puzzle, Passaparola)
   - giochi con un file solo → <file>.txt con tutte le domande + selezioni/*.txt (gruppi)
   - Categorie               → categorie.txt (le categorie da 20 domande) + selezioni/*.txt (gruppi)
   - Domande secche          → _editor/tutte.json (tutte le domande, con o senza categoria) + un .txt per quiz
   - Jeopardy, Logic, Passaparola → un .txt per quiz, nelle sottocartelle delle categorie
   Jeopardy e Categorie lavorano a domande singole, ognuna con la sua categoria.
   Usa le funzioni di index.html (escapeHtml, fetchText, dataRoot, renderFull, i parser dei giochi...):
   questo file viene caricato prima, ma tutto gira solo dopo che la pagina è pronta.
   ===================================================================== */

/* ---------- Utilità ---------- */
const edId = () => Math.random().toString(36).slice(2, 10);
// Un id letto da un file entra nell'HTML: se non è una parola semplice (file ricevuto da altri) se ne fa uno nuovo.
const edSafeId = id => typeof id === "string" && /^[\w-]{1,40}$/.test(id) ? id : edId();
const edClone = o => JSON.parse(JSON.stringify(o));
const edEsc = s => escapeHtml(s ?? "");
// Testo su una riga sola (i file dei quiz sono a righe).
const edOne = s => String(s ?? "").replace(/\s*\n\s*/g, " ").trim();
// Campo di un formato con "|" come separatore: il "|" dentro il testo diventa "/".
const edCell = s => edOne(s).replace(/\|/g, "/");
// Nome del file: i caratteri vietati da Windows diventano i loro gemelli Unicode (vedi fileSafe in index.html).
const edFileName = s => fileSafe(String(s || "").replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim()).replace(/[. ]+$/, "");
// Per confrontare testi e categorie: niente maiuscole, accenti o punteggiatura.
const edKey = s => edOne(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const edCmp = (a, b) => String(a).localeCompare(String(b), "it", {sensitivity: "base", numeric: true});
// Categorie: "Cultura generale" (quella generica, se non sai dove metterla) sempre per prima, poi in ordine alfabetico.
const edCatCmp = (a, b) => (edKey(b) === "cultura generale") - (edKey(a) === "cultura generale") || edCmp(a, b);
const edPts = d => { const n = parseInt(d?.points, 10); return Number.isFinite(n) ? n : null; };

async function edPost(url, body) {
  const res = await fetch(url, {method: "POST", headers: {"X-Frugames": "1"}, body});
  if (!res.ok) throw new Error(res.status === 404 || res.status === 405
    ? "Il server di Frugames è una versione vecchia: chiudi la finestrella di Frugames e riaprilo con Avvia Frugames.bat."
    : "Salvataggio non riuscito (errore " + res.status + ").");
}
const edWrite = (path, text) => edPost("/__write?path=" + encodeURIComponent(path), new Blob([text], {type: "text/plain;charset=utf-8"}));
const edDelete = path => edPost("/__delete?path=" + encodeURIComponent(path));
async function edList(dir, re) {
  const res = await fetch("/__list?dir=" + encodeURIComponent(dir), {cache: "no-store"});
  if (!res.ok) return [];
  return (await res.json()).filter(n => re.test(n)).sort((a, b) => a.localeCompare(b, "it", {numeric: true}));
}
async function edDirsOf(dir) {
  const res = await fetch("/__dirs?dir=" + encodeURIComponent(dir), {cache: "no-store"});
  return res.ok ? res.json() : [];
}
async function edReadJson(path, fallback) {
  try { return JSON.parse(await fetchText(path)); }
  catch (e) { if (/File non trovato/.test(e?.message || "")) return fallback; throw e; }
}
// I commenti (#) in cima a un file completo vengono conservati quando lo si risalva.
function edSplitComments(text) {
  const lines = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && (lines[i].trim().startsWith("#") || !lines[i].trim())) i++;
  return lines.slice(0, i).join("\n").trim();
}
const edLines = text => text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#"));
const edHtmlToText = html => { const d = new DOMParser().parseFromString(html || "", "text/html"); return (d.body.textContent || "").replace(/\s+/g, " ").trim(); };

/* ---------- Domande con categoria (Jeopardy, Categorie, Domande secche) ---------- */
// Le categorie di un documento: quelle già in ordine + quelle nuove trovate nelle domande.
function edCatsOf(cats, datas) {
  const out = [];
  const add = c => { c = edOne(c); if (c && !out.some(x => edKey(x) === edKey(c))) out.push(c); };
  (cats || []).forEach(add);
  (datas || []).forEach(d => add(d.cat));
  return out;
}
const edInCat = (datas, c) => datas.filter(d => edKey(d.cat) === edKey(c));
// In ordine di punti crescenti; quelle senza punti in fondo (o in cima).
function edSortPts(list, get = x => x.data, emptyFirst = edView.emptyFirst) {
  return list.map((x, n) => ({x, n})).sort((A, B) => {
    const a = edPts(get(A.x)), b = edPts(get(B.x));
    if (a === null || b === null) return a === b ? A.n - B.n : (a === null) === emptyFirst ? -1 : 1;
    return a - b || A.n - B.n;
  }).map(o => o.x);
}

/* ---------- I giochi: campi dei moduli, lettura e scrittura dei file ----------
   kind: single (un file con tutte le domande + gruppi) | groups (un file per quiz, in sottocartelle)
         | secche (Domande secche: tutte le domande in _editor/tutte.json + un file per quiz)
   pool: domande singole con categoria (need = quante ne servono per categoria)
   fields: i campi di una domanda (when(d, ctx): campo visibile solo in certi casi; ctx = "sfuse" | "doc")
   header: i campi del quiz intero (titolo...)
   read(text, name) → {header, cats, items}; write(header, items, cats) → testo; check(text, name) → avvisi (o errore) */
const ED_POINTS = ["1", "2", "3", "4", "5", "NO"];
const edIsBonanza = name => /^\s*bonanza\s*$/i.test(name || "");
// Modelli per le domande del Jeopardy: quelli con le opzioni (•) si aggiungono sotto la domanda già scritta.
const ED_JP_TEMPLATES = [
  {label: "Scelta multipla", text: "Domanda?\n• \n• \n• \n• "},
  {label: "Cosa sono…?", text: "Cosa sono A, B, C e D?\n• \n• \n• \n• "},
  {label: "Chi l'ha detto?", text: "«Citazione»\n• \n• \n• \n• "},
  {label: "Caressa o…?", text: "Caressa o [chi]: [citazione]"},
  {label: "Vero o falso?", text: "Vero o falso: [affermazione]"}
];
const ED_VICINO_HELP = `<div class="ed-legend-body">
    <p><b>Il numero</b> si scrive come viene: <code>652</code> · <code>1.234.567</code> · <code>1234,5</code> · <code>0,75</code> · <code>-12</code></p>
    <p><b>Moltiplicatori a parole</b>, subito dopo il numero:</p>
    <ul><li><b>mila</b> → × 1.000 &nbsp;<code>3 mila</code> = 3.000</li>
      <li><b>milioni</b> o <b>mln</b> → × 1.000.000 &nbsp;<code>10,4 milioni</code></li>
      <li><b>miliardi</b> o <b>mld</b> → × 1.000.000.000 &nbsp;<code>7,9 miliardi</code></li></ul>
    <p><b>Unità di misura</b>: dopo il numero (o il moltiplicatore). Si vedono nella risposta ma non contano nel calcolo:
      km, m, cm, mm, km², m², kg, g, t, l, ml, °C, anni, giorni, ore, minuti, secondi, €, $, %, abitanti…</p>
    <p>Esempi: <code>652 km</code> · <code>10,4 milioni di abitanti</code> · <code>8.849 m</code> · <code>1,5 miliardi €</code></p>
  </div>`;

const ED_SPECS = {
  1: {dir: "personaggi", file: "personaggi.txt", kind: "single", unit: "personaggio",
    fields: [
      {k: "name", label: "Nome del personaggio", wide: true},
      {k: "foto", label: "Foto", type: "image", folder: "personaggi/images"},
      {k: "facts", label: "Fatti (mandata 1 = indizi più difficili, 4 = più facili)", type: "list", min: 1, max: 40, addLabel: "Aggiungi un fatto",
        add: () => ({round: "1", date: "", text: ""}),
        fields: [{k: "round", label: "Mandata", type: "select", opts: ["1", "2", "3", "4"]}, {k: "date", label: "Data", ph: "1848 o 14 luglio 1855"}, {k: "text", label: "Fatto", wide: true}]}],
    blank: () => ({name: "", foto: "", facts: [{round: "1", date: "", text: ""}]}),
    sum: d => d.name, sub: d => `${(d.facts || []).length} fatti${d.foto ? " · foto " + d.foto : ""}`,
    read: text => ({items: parsePeople(text).map(p => ({name: p.name, foto: p.image || (p.imageNumber ? p.imageNumber + ".jpg" : ""),
      facts: p.rounds.flatMap((r, i) => r.map(f => ({round: String(i + 1), date: f.date, text: f.fact})))}))}),
    write: (h, items) => items.map(d => [edOne(d.name).replace(/:$/, ""), d.foto ? "FOTO: " + edOne(d.foto) : "",
      ...(d.facts || []).filter(f => edOne(f.text)).map(f => `${f.round}) ${edOne(f.date)} -> ${edOne(f.text)}`)].filter(Boolean).join("\n")).join("\n---\n"),
    check: text => { parsePeople(text); }},

  2: {dir: "scossa", file: "scossa.txt", kind: "single",
    fields: [
      {k: "category", label: "Categoria", ph: "BASKET"},
      {k: "question", label: "Domanda", type: "area", wide: true},
      {k: "options", label: "Risposte: almeno una deve avere NO (è quella che dà la scossa); le altre valgono i punti che scegli", type: "list", min: 2, max: 20, addLabel: "Aggiungi una risposta",
        add: () => ({name: "", value: "", points: "1"}),
        fields: [{k: "name", label: "Risposta", wide: true}, {k: "value", label: "Valore (facoltativo)"}, {k: "points", label: "Punti o NO", type: "points", list: "ed-points", ph: "1"}]}],
    blank: () => ({category: "", question: "", options: Array.from({length: 8}, (_, i) => ({name: "", value: "", points: i === 0 ? "NO" : "1"}))}),
    sum: d => d.question, sub: d => d.category,
    read: text => ({items: parseScossa(text).map(q => ({category: q.category, question: q.question,
      options: q.options.map(o => ({name: o.name, value: o.stat || "", points: o.wrong ? "NO" : String(o.points)}))}))}),
    write: (h, items) => items.map((d, i) => `${i + 1}) ${edOne(d.category) || "CATEGORIA"}\n${edOne(d.question)}\n\n` +
      (d.options || []).filter(o => edOne(o.name)).map(o => {
        const p = edOne(o.points).toUpperCase(), n = Math.max(0, parseInt(p, 10) || 0);
        return `${edCell(o.name).replace(/;/g, ",")} | ${edCell(o.value).replace(/;/g, ",")} | ${p === "NO" ? "NO" : n + (n === 1 ? " punto" : " punti")}`;
      }).join("\n")).join("\n\n"),
    check: text => { parseScossa(text); }},

  3: {dir: "vicino", file: "vicino.txt", kind: "single",
    fields: [{k: "question", label: "Domanda", type: "area", wide: true}, {k: "answer", label: "Risposta (con il numero)", ph: "652 km  oppure  10,4 milioni"},
      {k: "help", type: "help", label: "📏 Legenda: unità di misura e moltiplicatori a parole", html: ED_VICINO_HELP}],
    blank: () => ({question: "", answer: ""}),
    sum: d => d.question, sub: d => d.answer ? "= " + d.answer : "",
    read: text => ({items: parseNumero(text).map(q => ({question: q.question, answer: q.answerText}))}),
    write: (h, items) => items.map((d, i) => `${i + 1}) ${edOne(d.question)}\n= ${edOne(d.answer)}`).join("\n\n"),
    check: text => { parseNumero(text); }},

  4: {dir: "jeopardy", kind: "groups", pool: true, need: 5, points: true, board: true, bonanza: true, catReg: true, unit: "domanda",
    header: [{k: "title", label: "Titolo del tabellone"}],
    fields: [
      {k: "cat", label: "Categoria", type: "catpick"},
      {k: "points", label: "Punti", type: "number"},
      // Nel Bonanza ogni domanda viene da una delle altre categorie del tabellone.
      {k: "src", label: "Dalla categoria", type: "catpick", when: (d, ctx) => ctx === "doc" && edIsBonanza(d.cat)},
      {k: "q", label: "Domanda", type: "area", wide: true, templates: ED_JP_TEMPLATES},
      {k: "a", label: "Risposta", wide: true},
      {k: "qm", label: "Foto, audio o video con la domanda (facoltativo)", type: "image", media: true, folder: "jeopardy/_media"},
      {k: "am", label: "Foto, audio o video con la risposta (facoltativo)", type: "image", media: true, folder: "jeopardy/_media"}],
    blank: () => ({cat: "", points: "", src: "", q: "", qm: "", a: "", am: ""}),
    sum: d => edOne(d.q),
    sub: d => [d.a ? "= " + edOne(d.a) : "", edIsBonanza(d.cat) && edOne(d.src) ? "dalla categoria " + edOne(d.src) : ""].filter(Boolean).join(" · "),
    // Le opzioni delle domande a scelta multipla: nel file " • " in fila, nell'editor una per riga.
    read: (text, name) => {
      const mc = s => s.replace(/\s+•\s+/g, "\n• ");
      if (/\.html?$/i.test(name)) {
        const j = parseJeopardy(text, name);
        const qText = html => { const m = jpSplitMc(html || ""); return m ? [edHtmlToText(m.q), ...m.opts.map(o => "• " + edHtmlToText(o))].join("\n") : edHtmlToText(html); };
        return {header: {title: j.title}, converted: true, cats: j.cats.map(c => c.name),
          items: j.cats.flatMap(c => c.items.filter(Boolean).map(it => ({cat: c.name, points: String(it.points), src: it.from || "", q: qText(it.q), a: edHtmlToText(it.a)})))};
      }
      const header = {title: fileShow(name.replace(/\.txt$/i, ""))}, cats = [], items = [];
      let cur = null;
      for (const line of edLines(text)) {
        let m;
        if ((m = line.match(/^titolo\s*:\s*(.+)$/i))) header.title = m[1].trim();
        else if ((m = line.match(/^==+\s*(.+?)\s*=*$/))) { cur = m[1]; cats.push(cur); }
        else if (cur !== null && line.includes("|")) {
          const [p, q0 = "", ...a0] = line.split("|").map(s => s.trim());
          const [q, qm] = jpTakeMedia(q0), [a, am] = jpTakeMedia(a0.join(" | "));
          const from = q.match(/^\[(.+?)\]\s*(.*)$/);
          items.push({cat: cur, points: p, src: from ? from[1].trim() : "", q: mc(from ? from[2] : q), qm, a, am});
        }
      }
      return {header, cats, items};
    },
    write: (h, items, cats) => `TITOLO: ${edOne(h.title)}\n\n` + edCatsOf(cats, items).map(c => {
      // Senza punti: 100 in più della domanda prima.
      let last = 0;
      const list = edSortPts(edInCat(items, c), d => d, false).map(d => { last = edPts(d) ?? last + 100; return {...d, points: last}; });
      return list.length ? `== ${edOne(c)}\n` + list.map(d => `${d.points} |${edIsBonanza(c) && edOne(d.src) ? "[" + edCell(d.src).replace(/[\[\]]/g, "") + "] " : ""}${edCell(d.q)}${edMediaTok(d.qm)} | ${edOne(d.a)}${edMediaTok(d.am)}`).join("\n") : "";
    }).filter(Boolean).join("\n\n"),
    // Il Bonanza non ha domande sue: ognuna viene da una categoria dell'elenco (solo un avviso se manca).
    check: text => {
      parseJeopardy(text, "quiz.txt");
      return ED_SPECS[4].read(text, "quiz.txt").items.filter(d => edIsBonanza(d.cat) && !edOne(d.src))
        .map(d => `Bonanza ${d.points}: indica da quale categoria viene la domanda.`);
    },
    // Nelle sfuse il Bonanza non esiste: la domanda va nella sua categoria.
    toSfuse: d => edIsBonanza(d.cat) ? {...d, cat: edOne(d.src) || "Senza categoria", src: ""} : {...d, src: ""}},

  5: {dir: "descritti", file: "descritti.txt", kind: "single", pool: true, catGame: true,
    fields: [
      {k: "cat", label: "Categoria", list: "ed-cats", ph: "Videogiochi"},
      {k: "title", label: "Cosa si deve indovinare", wide: true},
      {k: "clues", label: "Indizi (i punti: si parte dal più alto, il più difficile)", type: "list", min: 1, max: 6, addLabel: "Aggiungi un indizio",
        add: () => ({n: "1", text: ""}),
        fields: [{k: "n", label: "Punti", type: "number"}, {k: "text", label: "Indizio", wide: true}]}],
    blank: () => ({cat: "", title: "", clues: [3, 2, 1].map(n => ({n: String(n), text: ""}))}),
    sum: d => d.title, sub: d => d.cat,
    // Senza "== Categoria" sopra: nell'editor stanno in "Senza categoria" e nel file restano in cima senza intestazione.
    read: text => {
      const items = parseDescritti(text).map(it => ({cat: it.cat || "Senza categoria", title: it.title, clues: it.clues.map(c => ({n: String(c.n), text: c.text}))}));
      return {cats: [...new Set(items.map(d => d.cat))], items};
    },
    write: (h, items, cats) => {
      const none = c => edKey(c) === edKey("Senza categoria");
      const all = edCatsOf(cats, items).sort((a, b) => none(b) - none(a));
      return all.filter(c => edInCat(items, c).length).map(cat => (none(cat) ? "" : `== ${cat}\n\n`) + edInCat(items, cat).map(d =>
        [edOne(d.title), ...(d.clues || []).filter(c => edOne(c.text)).map(c => `${Number(c.n) || 1}) ${edOne(c.text)}`)].join("\n")).join("\n\n")).join("\n\n");
    },
    check: text => { parseDescritti(text); }},

  6: {dir: "anime", file: "anime.txt", kind: "single",
    fields: [{k: "title", label: "Anime"}, {k: "desc", label: "Descrizione fatta male", type: "area", wide: true}],
    blank: () => ({title: "", desc: ""}),
    sum: d => d.title, sub: d => d.desc,
    read: text => ({items: parseAnime(text).map(it => ({title: it.title, desc: it.clues[0].text}))}),
    write: (h, items) => items.map(d => `${edCell(d.title)} | ${edOne(d.desc)}`).join("\n"),
    check: text => { parseAnime(text); }},

  7: {dir: "categorie", file: "categorie.txt", kind: "single", pool: true, need: 20, unit: "domanda", catGame: true,
    fields: [{k: "cat", label: "Categoria", list: "ed-cats", ph: "Geografia"}, {k: "q", label: "Domanda", wide: true}, {k: "a", label: "Risposta", wide: true}],
    blank: () => ({cat: "", q: "", a: ""}),
    sum: d => edOne(d.q), sub: d => d.a ? "= " + edOne(d.a) : "",
    read: text => {
      const cats = [], items = [];
      let cur = null;
      for (const line of edLines(text)) {
        const m = line.match(/^==+\s*(.+?)\s*=*$/);
        if (m) { cur = m[1]; cats.push(cur); }
        else if (cur !== null && line.includes("|")) { const i = line.indexOf("|"); items.push({cat: cur, q: line.slice(0, i).trim(), a: line.slice(i + 1).trim()}); }
      }
      return {cats, items};
    },
    write: (h, items, cats) => edCatsOf(cats, items).map(c => {
      const list = edInCat(items, c);
      return list.length ? `== ${edOne(c)}\n` + list.map(d => `${edCell(d.q)} | ${edOne(d.a)}`).join("\n") : "";
    }).filter(Boolean).join("\n\n"),
    check: text => {
      parseCategorie(text);
      const r = ED_SPECS[7].read(text);
      return edCatsOf(r.cats, r.items).map(c => [c, edInCat(r.items, c).length]).filter(([, n]) => n < 20)
        .map(([c, n]) => `La categoria «${c}» ha ${n} domande: nel gioco compare solo quando arriva a 20.`);
    }},

  8: {dir: "settesecondi", file: "settesecondi.txt", kind: "single", unit: "argomento",
    fields: [
      {k: "name", label: "Argomento", wide: true},
      {k: "rows", label: "Una domanda per giocatore", type: "list", min: 1, max: 12, addLabel: "Aggiungi una domanda",
        add: () => ({text: ""}), fields: [{k: "text", label: "Domanda", wide: true, ph: "4 marche di moto"}]}],
    blank: () => ({name: "", rows: [{text: ""}, {text: ""}, {text: ""}]}),
    sum: d => d.name, sub: d => (d.rows || []).map(r => r.text).filter(Boolean).join(" · "),
    read: text => ({items: parseSette(text).map(c => ({name: c.name, rows: c.rows.map(t => ({text: t}))}))}),
    write: (h, items) => items.map(d => `== ${edOne(d.name)}\n` + (d.rows || []).filter(r => edOne(r.text)).map(r => edOne(r.text).replace(/^=+/, "")).join("\n")).join("\n\n"),
    check: text => { parseSette(text); }},

  9: {dir: "tolkien", file: "tolkien.txt", kind: "single", unit: "nome",
    fields: [{k: "name", label: "Nome", ph: "FINARFIN"}, {k: "kind", label: "È un…", type: "select", opts: [["A", "💊 Antidepressivo"], ["T", "🧝 Personaggio di Tolkien"]]},
      {k: "desc", label: "Descrizione (si vede dopo la risposta)", type: "area", wide: true}],
    blank: () => ({name: "", kind: "T", desc: ""}),
    sum: d => d.name, sub: d => (d.kind === "A" ? "💊 " : "🧝 ") + (d.desc || ""),
    read: text => ({items: parseTolkien(text).map(it => ({name: it.name, kind: it.kind, desc: it.desc}))}),
    write: (h, items) => items.map(d => `${edCell(d.name)} | ${d.kind === "A" ? "A" : "T"} | ${edOne(d.desc)}`).join("\n"),
    check: text => { parseTolkien(text); }},

  10: {dir: "rebus", file: "rebus.txt", kind: "single", unit: "rebus",
    fields: [{k: "img", label: "Immagine del rebus", type: "image", folder: "rebus"}, {k: "solution", label: "Soluzione", wide: true}],
    blank: () => ({img: "", solution: ""}),
    sum: d => d.solution || "(soluzione da scrivere)", sub: d => d.img,
    read: text => ({items: parseRebus(text).map(it => ({img: it.img, solution: it.solution}))}),
    write: (h, items) => items.map(d => `${edCell(d.img)} | ${edOne(d.solution) || "???"}`).join("\n"),
    check: text => { parseRebus(text); }},

  11: {dir: "top5", file: "top5.txt", kind: "single",
    fields: [
      {k: "q", label: "Domanda (la classifica)", wide: true},
      {k: "answers", label: "Le 5 risposte, dalla 1ª alla 5ª", type: "list", fixed: 5, rowLabel: i => (i + 1) + "°",
        fields: [{k: "name", label: "Risposta", wide: true}, {k: "value", label: "Valore (facoltativo)"},
          {k: "alt", label: "Altre risposte valide", wide: true, ph: "Di Maria / Angel Di Maria"}]},
      {k: "tie", label: "A pari merito oltre il 5° (facoltativo): uno per riga, «Nome = valore». Valgono anche loro per la posizione con lo stesso valore", type: "area", wide: true}],
    blank: () => ({q: "", answers: Array.from({length: 5}, () => ({name: "", value: "", alt: ""})), tie: ""}),
    sum: d => d.q, sub: d => (d.answers || []).map(a => a.name).filter(Boolean).join(" · "),
    read: text => ({items: parseTop5(text).map(q => ({q: q.q, answers: q.items.map(it => ({name: it.name, value: it.value, alt: (it.alts || []).join(" / ")})),
      tie: aggTieStr((q.tie || []).map(it => ({name: [it.name, ...(it.alts || [])].join(" / "), value: it.value})))}))}),
    write: (h, items) => items.map(d => `== ${edOne(d.q)}\n` + (d.answers || []).map((a, i) => `${i + 1} | ${[a.name, ...String(a.alt || "").split("/")].map(edCell).filter(Boolean).join(" / ")} | ${edOne(a.value)}`).join("\n")
      + aggTieList(d.tie).map((t, i) => `\n${i + 6} | ${t.name.split(/\s+\/\s+/).map(edCell).filter(Boolean).join(" / ")} | ${edOne(t.value)}`).join("")).join("\n\n"),
    check: text => { parseTop5(text); }},

  12: {dir: "logic", kind: "groups", unit: "cella", board: true,
    header: [{k: "title", label: "Titolo del puzzle"}, {k: "lives", label: "Vite proposte", type: "number"}, {k: "start", label: "Cella già scoperta all'inizio", ph: "A1"},
      {k: "rows", label: "Nomi delle righe 1, 2, 3… (separati da |: li vedi solo tu e in modalità test)", wide: true, ph: "Shonen | Seinen | Isekai", list: true},
      {k: "cols", label: "Nomi delle colonne A, B, C… (separati da |)", wide: true, ph: "Protagonista | Cattivo | Spalla", list: true}],
    fields: [{k: "cell", label: "Cella", ph: "A1", when: (d, ctx) => ctx !== "sfuse"},
      {k: "answers", label: "Risposta (il nome che compare nel gioco)", wide: true, ph: "Naruto Uzumaki"},
      {k: "alt", label: "Altre risposte valide (separate da /)", wide: true, ph: "Naruto / Uzumaki"},
      {k: "clue", label: "Indizio", type: "area", wide: true}],
    blank: () => ({cell: "", answers: "", alt: "", clue: ""}),
    sum: d => `${d.cell ? edOne(d.cell).toUpperCase() + " · " : ""}${(d.answers || "").split("/")[0].trim()}`, sub: d => d.clue,
    read: (text, name) => {
      const header = {title: fileShow(name.replace(/\.txt$/i, "")), lives: "", start: "", rows: "", cols: ""}, items = [];
      for (const line of edLines(text)) {
        let m;
        if ((m = line.match(/^titolo\s*:\s*(.+)$/i))) header.title = m[1].trim();
        else if ((m = line.match(/^vite\s*:\s*(\d+)$/i))) header.lives = m[1];
        else if ((m = line.match(/^inizio\s*:\s*(\S+)$/i))) header.start = m[1].toUpperCase();
        else if ((m = line.match(/^righe\s*:\s*(.*)$/i))) header.rows = m[1].trim();
        else if ((m = line.match(/^colonne\s*:\s*(.*)$/i))) header.cols = m[1].trim();
        else { const [cell = "", answers = "", ...clue] = line.split("|").map(s => s.trim()); const [name = "", ...alt] = answers.split(/\s*\/\s*/); items.push({cell: cell.toUpperCase(), answers: name, alt: alt.join(" / "), clue: clue.join(" | ")}); }
      }
      return {header, items};
    },
    write: (h, items) => [`TITOLO: ${edOne(h.title)}`, Number(h.lives) ? `VITE: ${Number(h.lives)}` : "", edOne(h.start) ? `INIZIO: ${edOne(h.start).toUpperCase()}` : "",
      edLgNames(h.rows).some(Boolean) ? `RIGHE: ${edLgNames(h.rows).join(" | ")}` : "", edLgNames(h.cols).some(Boolean) ? `COLONNE: ${edLgNames(h.cols).join(" | ")}` : ""].filter(Boolean).join("\n") + "\n\n" +
      items.map(d => `${edOne(d.cell).toUpperCase()} | ${[d.answers, ...String(d.alt || "").split("/")].map(edCell).filter(Boolean).join(" / ")} | ${edOne(d.clue)}`).join("\n"),
    check: (text, name) => {
      parseLogic(text, name);
      const cells = ED_SPECS[12].read(text, name).items.map(d => d.cell);
      return [...new Set(cells.filter((c, i) => cells.indexOf(c) !== i))].map(c => `La cella ${c} è scritta due volte: vale l'ultima.`);
    }},

  13: {dir: "passaparola", kind: "groups", unit: "lettera",
    header: [{k: "title", label: "Titolo della ruota"}],
    fields: [{k: "L", label: "Lettera", ph: "A"}, {k: "ans", label: "Risposta"}, {k: "def", label: "Definizione", type: "area", wide: true}],
    blank: () => ({L: "", def: "", ans: ""}),
    sum: d => `${(d.L || "?").toUpperCase()} · ${d.ans || ""}`, sub: d => d.def,
    read: (text, name) => {
      const header = {title: fileShow(name.replace(/\.txt$/i, ""))}, items = [];
      for (const line of edLines(text)) {
        const m = line.match(/^titolo\s*:\s*(.+)$/i);
        if (m) { header.title = m[1].trim(); continue; }
        const [L = "", def = "", ...ans] = line.split("|").map(s => s.trim());
        items.push({L: L.toUpperCase(), def, ans: ans.join(" | ")});
      }
      return {header, items};
    },
    // Le lettere vengono scritte in ordine alfabetico, come nella ruota.
    write: (h, items) => `TITOLO: ${edOne(h.title)}\n\n` + [...items].sort((a, b) => edOne(a.L).localeCompare(edOne(b.L))).map(d => `${edOne(d.L).toUpperCase().slice(0, 1)} | ${edCell(d.def)} | ${edOne(d.ans)}`).join("\n"),
    check: (text, name) => { parsePp(text, name); }},

  // Domande secche: come Dinne 20, un file solo diviso per "== Categoria" (squadre.txt) + gruppi in selezioni/.
  14: {dir: "squadre", file: "squadre.txt", kind: "single", pool: true, unit: "domanda", catGame: true,
    fields: [
      {k: "cat", label: "Categoria", list: "ed-cats", ph: "Geografia"},
      {k: "q", label: "Domanda", type: "area", wide: true},
      {k: "opts", label: "Risposte (spunta quella giusta)", type: "list", min: 2, max: 8, addLabel: "Aggiungi una risposta",
        add: () => ({text: "", ok: false}),
        fields: [{k: "ok", label: "Giusta", type: "check", one: true}, {k: "text", label: "Risposta", wide: true}]}],
    blank: () => ({cat: "", q: "", opts: Array.from({length: 4}, (_, i) => ({text: "", ok: i === 0}))}),
    sum: d => edOne(d.q), sub: d => (d.opts || []).map(o => (o.ok ? "✔ " : "") + o.text).filter(s => s.trim()).join(" · "),
    read: (text, name) => {
      const items = parseTv(text, name || "squadre.txt").qs.map(q => ({cat: q.cat || "Senza categoria", q: q.q, opts: q.opts.map(o => ({text: o.text, ok: o.ok}))}));
      return {cats: [...new Set(items.map(d => d.cat))], items};
    },
    write: (h, items, cats) => edCatsOf(cats, items).map(c => {
      const list = edInCat(items, c);
      return list.length ? `== ${edOne(c)}\n\n` + list.map((d, i) => `${i + 1}) ${edOne(d.q)}\n` +
        (d.opts || []).filter(o => edOne(o.text)).map(o => (o.ok ? "* " : "") + edOne(o.text).replace(/^\*+\s*/, "")).join("\n")).join("\n\n") : "";
    }).filter(Boolean).join("\n\n"),
    check: (text, name) => { parseTv(text, name || "squadre.txt"); }},

  15: {dir: "atempo", file: "atempo.txt", kind: "single",
    fields: [{k: "q", label: "Domanda", type: "area", wide: true}, {k: "a", label: "Risposta", wide: true}],
    blank: () => ({q: "", a: ""}),
    sum: d => d.q, sub: d => d.a,
    read: text => ({items: parseAtempo(text).map(it => ({q: it.q, a: it.a}))}),
    write: (h, items) => items.map(d => `${edCell(d.q)} | ${edOne(d.a)}`).join("\n"),
    check: text => { parseAtempo(text); }},

  16: {dir: "sbaglia", file: "sbaglia.txt", kind: "single", pool: true, unit: "domanda", catGame: true,
    fields: [{k: "cat", label: "Categoria", list: "ed-cats", ph: "Calcio"}, {k: "q", label: "Domanda", type: "area", wide: true}, {k: "ok", label: "Risposta giusta", wide: true}, {k: "ko", label: "Risposta sbagliata", wide: true}],
    blank: () => ({cat: "", q: "", ok: "", ko: ""}),
    sum: d => d.q, sub: d => `✓ ${d.ok || ""} · ✗ ${d.ko || ""}`,
    // Righe senza "== Categoria" sopra: finiscono in "Senza categoria" (così riscrivendo il file non si perdono).
    read: text => {
      const items = parseSbaglia(text).map(it => ({cat: it.cat || "Senza categoria", q: it.q, ok: it.ok, ko: it.ko}));
      return {cats: [...new Set(items.map(d => d.cat))], items};
    },
    write: (h, items, cats) => edCatsOf(cats, items).map(c => {
      const list = edInCat(items, c);
      return list.length ? `== ${edOne(c)}\n` + list.map(d => `${edCell(d.q)} | ${edCell(d.ok)} | ${edCell(d.ko)}`).join("\n") : "";
    }).filter(Boolean).join("\n\n"),
    check: text => { parseSbaglia(text); }}
};
const ED_ORDER = [14, 15, 2, 3, 1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16];
// Lo stesso ordine del menù «Gioca» (quiz/giochi.txt, tessere spostate); i giochi nascosti lì vanno in fondo.
const edGameOrder = () => { const menu = (typeof menuGames !== "undefined" ? menuGames : []).map(g => g.m).filter(m => ED_ORDER.includes(m));
  return [...menu, ...ED_ORDER.filter(m => !menu.includes(m) && gameTitle(m))]; };   // senza nome = Anime, ora dentro Cose descritte male
// Nomi di righe o colonne del Logic puzzle: "a | b | c" (senza i vuoti in fondo).
function edLgNames(s) {
  const list = String(s || "").split("|").map(x => edOne(x));
  while (list.length && !list[list.length - 1]) list.pop();
  return list;
}

/* ---------- Stato ---------- */
let ed = {view: "home"};   // home | game {m, tab} | doc {m, tab, doc}
let edG = null;            // dati del gioco aperto: {m, sfuse: {items}, bozze, completi, groups, files, total}
let edForm = null;         // modulo aperto: {where: "sfuse"|"doc", idx (null = nuova), data}
let edModal = null;        // finestra: {kind: "tobozza"|"name"|"confirm"|"pick"|"cats", ...}
let edSel = new Set();     // sfuse selezionate (per copiarle in una bozza o in tutte le domande)
// Come si vedono gli elenchi: per categoria o in fila, filtro "già usate", domande senza punti in cima, categorie chiuse, tabellone.
const edView = {flat: false, filter: "all", emptyFirst: false, open: new Set(), board: true};   // categorie aperte (di partenza tutte chiuse); bozze di Jeopardy e Logic: tabellone
let edMsg = "", edErr = "", edWarn = [];
let edBusy = false;
let edProvaOn = false;     // partita di prova di una bozza in corso: "← Menù" riporta qui
const edImgs = {};         // immagini disponibili per cartella

const edSpec = () => ED_SPECS[ed.m];
const edBase = m => dataRoot() + "/" + ED_SPECS[m].dir;
const edSfusePath = m => edBase(m) + "/_editor/" + (ED_SPECS[m].kind === "secche" ? "tutte.json" : "sfuse.json");
const edBozzeDir = m => edBase(m) + "/_editor/bozze";
const edTotalePath = m => edBase(m) + "/" + ED_SPECS[m].file;
// Dinne 20 e Avanti un altro: una bozza sola divisa per categorie, «Categorie complete» e gruppi di categorie.
const edCatGame = m => !!ED_SPECS[m]?.catGame;
// Una categoria si può confermare: con need (Dinne 20) servono esattamente need domande, senza (Avanti un altro) basta una.
const edNeedOk = (spec, n) => spec.need ? n === spec.need : n > 0;
const edNeedTxt = spec => spec.need ? `esattamente ${spec.need} domande` : "almeno una domanda";
const edHasBozze = m => ED_SPECS[m].kind === "groups" || edCatGame(m);
const edUnit = m => ED_SPECS[m].unit || "domanda";
// "Nuova domanda" ma "Nuovo personaggio", "una domanda" ma "un rebus".
const edFem = m => /^(domanda|categoria|cella|lettera)/.test(edUnit(m));
const edNew = m => (edFem(m) ? "Nuova " : "Nuovo ") + edUnit(m);

/* ---------- Finestra di conferma (al posto di confirm/alert del browser) ---------- */
// Risponde true solo con il pulsante OK; Annulla, Esc, Indietro o tocco fuori = false.
function fruConfirm(text, {ok = "OK", cancel = "Annulla"} = {}) {
  const d = document.createElement("dialog");
  d.className = "fru-ask";
  d.setAttribute("closedby", "any");
  d.setAttribute("aria-label", cancel ? "Conferma" : "Avviso");
  d.innerHTML = `<form method="dialog" class="ed-dialog"><div class="fru-ask-icon" aria-hidden="true">${cancel ? "❓" : "💡"}</div><p class="fru-ask-text"></p>
    <div class="ed-dialog-actions">${cancel ? `<button class="plain-button" value="" autofocus>${edEsc(cancel)}</button>` : ""}<button class="plain-button confirm" value="ok"${cancel ? "" : " autofocus"}>${edEsc(ok)}</button></div></form>`;
  d.querySelector(".fru-ask-text").textContent = text;
  // I tasti premuti nella finestra non arrivano ai giochi o all'editor sotto (Esc chiude solo la finestra).
  d.addEventListener("keydown", event => event.stopPropagation());
  document.body.append(d);
  d.showModal();
  return new Promise(resolve => d.addEventListener("close", () => { resolve(d.returnValue === "ok"); d.remove(); }));
}
const fruAlert = text => fruConfirm(text, {cancel: ""});

/* ---------- Schermata d'inizio ---------- */
// Versione dell'app: alzala a ogni modifica pubblicata e scrivi le novità in VERSIONI.txt.
const FRU_VERSION = "1.11";
function landingHtml() {
  return `
    <section class="view menu landing">
      <div class="app-tools">
        <button class="pill-btn app-install" type="button" data-app="install">📲 Installa l'app</button>
        <button class="pill-btn app-fs" type="button" data-app="fs"><span class="fs-on">⛶ Schermo intero</span><span class="fs-off">✕ Esci dallo schermo intero</span></button>
        <button class="pill-btn" type="button" data-app="transfer">📦 Trasferisci quiz</button>
        <button class="pill-btn" type="button" data-look="open">🎨 Stile e colori</button>
      </div>
      <header class="menu-head">
        <div class="eyebrow">Sessione giochi</div>
        <h1 class="logo-heading"><button class="logo-button" type="button" aria-label="Frugames: fai girare il logo"><span class="logo-float"><span class="logo-tilt"><span class="logo-spin"><img src="frugamesLogo.png" alt="Frugames" class="home-logo" draggable="false"><span class="logo-gloss" aria-hidden="true"></span></span></span></span></button></h1>
      </header>
      <div class="landing-choices">
        <button class="tile tile--active landing-tile" type="button" data-ed="area" data-a="play"><span class="landing-icon">🎮</span><h2>Gioca</h2><p>Tutti i giochi, oppure le sessioni con i giochi scelti e i punti.</p></button>
        <button class="tile tile--active landing-tile" type="button" data-ed="area" data-a="write"><span class="landing-icon">✏️</span><h2>Scrivi i quiz</h2><p>Domande sfuse, bozze e quiz completi di ogni gioco.</p></button>
      </div>
      <footer class="menu-footer">Frugames versione ${FRU_VERSION} · <button class="fru-news-btn" type="button" data-fru-news>📜 Novità delle versioni</button></footer>
    </section>`;
}

/* ---------- Novità delle versioni: VERSIONI.txt in una finestra (si chiude con ✕, Esc o Indietro) ---------- */
async function fruNewsOpen() {
  document.querySelector(".app-dialog")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "ed-overlay app-dialog";
  overlay.innerHTML = `<div class="ed-dialog ed-dialog--wide fru-news" role="dialog" aria-modal="true" aria-labelledby="fru-news-title">
      <h3 id="fru-news-title">📜 Novità delle versioni</h3>
      <p class="ed-help">Questa è la versione ${FRU_VERSION}.</p>
      <pre class="fru-news-text">Carico…</pre>
      <div class="ed-dialog-actions"><button class="plain-button confirm" type="button" data-fru-news-close>✕ Chiudi</button></div>
    </div>`;
  document.body.append(overlay);
  const box = overlay.querySelector(".fru-news-text");
  try {
    const res = await fetch("VERSIONI.txt", {cache: "no-store"});
    if (!res.ok) throw new Error();
    // Senza le prime righe di spiegazione: si parte dalla prima versione.
    const text = (await res.text()).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    const i = text.search(/^\d+\.\d+ /m);
    box.textContent = (i > 0 ? text.slice(i) : text).trim();
  } catch { box.textContent = "Non riesco a leggere le novità (serve aggiornare l'app con internet)."; }
}
document.addEventListener("click", event => {
  if (event.target.closest("[data-fru-news]")) { fruNewsOpen(); return; }
  const dlg = event.target.closest(".app-dialog");
  if (dlg && dlg.querySelector(".fru-news") && (event.target.closest("[data-fru-news-close]") || event.target === dlg)) dlg.remove();
});

/* ---------- Caricamento ---------- */
async function edLoadGame(m) {
  const spec = ED_SPECS[m], base = edBase(m);
  const sfuse = await edReadJson(edSfusePath(m), {items: []});
  sfuse.items = (sfuse.items || []).map(s => ({id: edSafeId(s.id), data: s.data || {}, used: s.used || []}));
  const bozze = [];
  if (edHasBozze(m)) for (const f of await edList(edBozzeDir(m), /\.json$/i)) {
    const path = edBozzeDir(m) + "/" + f;
    try {
      const b = JSON.parse(await fetchText(path)), datas = (b.items || []).map(it => it.data || {});
      bozze.push({name: b.name || fileShow(f.replace(/\.json$/i, "")), path, count: datas.length, cats: spec.pool ? edCatsOf(b.cats, datas) : []});
    } catch { bozze.push({name: fileShow(f), path, count: 0, cats: [], broken: true}); }
  }
  const completi = [], groups = [], files = [];
  let total = 0;
  if (spec.kind === "single") {
    try { const t = await edReadDoc(m, edTotalePath(m)); total = spec.pool ? t.cats.length : t.items.length; } catch { total = "?"; }
    for (const f of await edList(base + "/selezioni", /\.txt$/i)) files.push({label: fileShow(f.replace(/\.txt$/i, "")), path: base + "/selezioni/" + f});
  } else if (spec.kind === "secche") {
    for (const f of await edList(base, /\.txt$/i)) if (!/^template\.txt$/i.test(f)) files.push({label: fileShow(f.replace(/\.txt$/i, "")), path: base + "/" + f});
  } else {
    const re = m === 4 ? /\.(txt|html?)$/i : /\.txt$/i;
    let config = [];
    try { config = parseJpGroups(await fetchText(base + "/_categorie.txt")); } catch {}
    const dirs = await edDirsOf(base);
    for (const g of config) groups.push({dir: g.dir, name: g.name});
    for (const d of dirs) if (d !== "selezioni" && !groups.some(g => g.dir === d)) groups.push({dir: d, name: d});
    for (const g of groups) for (const f of await edList(base + "/" + g.dir, re)) completi.push({label: fileShow(f.replace(/\.(txt|html?)$/i, "")), path: base + "/" + g.dir + "/" + f, group: g.name, dir: g.dir});
    for (const f of await edList(base, re)) completi.push({label: fileShow(f.replace(/\.(txt|html?)$/i, "")), path: base + "/" + f, group: "Altri", dir: ""});
  }
  edG = {m, sfuse, bozze, completi, groups, files, total, reg: []};
  if (spec.kind === "secche") await edUsedSecche();
  if (spec.catReg) await edLoadReg();
}

/* ---------- Jeopardy: l'elenco delle categorie (_editor/categorie.json) ----------
   Ogni nome è unico: maiuscole, accenti e punteggiatura non contano. Il Bonanza non è nell'elenco. */
const edRegPath = () => edBase(4) + "/_editor/categorie.json";
const edReg = () => edG?.reg || [];
const edRegFind = name => edReg().find(c => edKey(c) === edKey(name));
const edRegName = name => { name = edOne(name).replace(/[\[\]|]/g, ""); return edIsBonanza(name) ? "Bonanza" : edRegFind(name) || name; };
const edSaveReg = () => edWrite(edRegPath(), JSON.stringify({cats: edG.reg}, null, 1));
async function edRegAdd(...names) {
  let changed = false;
  for (let n of names) {
    n = edOne(n);
    if (!n || !edKey(n) || edIsBonanza(n) || n === "Senza categoria" || edRegFind(n)) continue;
    edG.reg.push(n);
    changed = true;
  }
  if (changed) { edG.reg.sort(edCatCmp); await edSaveReg(); }
}
// La prima volta l'elenco si fa con le categorie già usate: sfuse, bozze e Jeopardy creati.
async function edLoadReg() {
  const saved = await edReadJson(edRegPath(), null);
  if (Array.isArray(saved?.cats)) { edG.reg = saved.cats.filter(c => edOne(c)).sort(edCatCmp); return; }
  const names = [];
  edG.sfuse.items.forEach(s => names.push(s.data.cat));
  edG.bozze.forEach(b => names.push(...(b.cats || [])));
  for (const c of edG.completi) {
    try { const r = ED_SPECS[4].read(await fetchText(c.path), c.path.split("/").pop()); names.push(...r.cats, ...r.items.map(d => d.src)); } catch {}
  }
  edG.reg = [];
  await edRegAdd(...names.filter(n => !/^cat\s*\d+$/i.test(edOne(n))));   // non i segnaposto "Cat4"
  if (!edG.reg.length) await edSaveReg();
}
// Rinominando una categoria cambiano le sfuse e le bozze (i Jeopardy completi restano come sono).
async function edRegRename(old, name) {
  const same = c => edKey(c) === edKey(old);
  for (const s of edG.sfuse.items) if (same(s.data.cat)) s.data.cat = name;
  await edSaveSfuse();
  for (const b of edG.bozze) {
    if (b.broken) continue;
    const doc = await edReadBozza(b.path);
    let changed = false;
    doc.cats = doc.cats.map(c => same(c) ? (changed = true, name) : c);
    for (const it of doc.items) {
      if (same(it.data.cat)) { it.data.cat = name; changed = true; }
      if (same(it.data.src)) { it.data.src = name; changed = true; }
    }
    if (changed) { await edSaveBozza(doc); b.cats = doc.cats; }
  }
}

// Scelta della categoria (Jeopardy): una dell'elenco o una nuova, che entra anche nell'elenco.
function edCatPickHtml(attr, value, o = {}) {
  const v = edOne(value), all = [...edReg()];
  const add = c => { c = edOne(c); if (c && !edIsBonanza(c) && !all.some(x => edKey(x) === edKey(c))) all.push(c); };
  (o.extra || []).forEach(add);
  if (!edIsBonanza(v)) add(v);
  all.sort(edCatCmp);
  if (o.bonanza) all.push("Bonanza");
  const sel = all.find(x => edKey(x) === edKey(v)) ?? "";
  return `<span class="ed-catpick"><select class="g3-input" ${attr} data-catsel>
      ${o.empty !== undefined ? `<option value="" ${sel ? "" : "selected"}>${edEsc(o.empty)}</option>` : sel ? "" : `<option value="" selected disabled>Scegli la categoria…</option>`}
      ${all.map(c => `<option value="${edEsc(c)}" ${c === sel ? "selected" : ""}>${edEsc(c)}</option>`).join("")}
      <option value="__new__">➕ Nuova categoria…</option></select>
    <input class="g3-input ed-catnew" type="text" data-catnew placeholder="Nome della nuova categoria" autocomplete="off" hidden></span>`;
}
// Il valore scelto (o scritto, se è una categoria nuova).
const edCatRead = sel => !sel ? "" : sel.value !== "__new__" ? sel.value : edOne(sel.parentElement.querySelector("[data-catnew]")?.value);
// La categoria scritta in una finestra (Jeopardy: dall'elenco; Categorie: testo libero).
const edModalCat = () => { const e = activeView.querySelector("#ed-cat"); return e?.matches("select") ? edCatRead(e) : e?.value || ""; };
// Jeopardy: il nome giusto dall'elenco (e le categorie nuove entrano nell'elenco).
async function edRegUse(name) {
  if (!edSpec().catReg) return edOne(name);
  const n = edRegName(name);
  await edRegAdd(n);
  return n;
}

/* ---------- Categorie: una bozza sola con tutte le categorie da finire ---------- */
async function edCatBozzaIdx() {
  if (!edG.bozze.length) await edNewBozza("Categorie da finire");
  return 0;
}

// Domande secche: in quali quiz è già ogni domanda (confrontando il testo).
async function edUsedSecche() {
  const where = new Map();
  for (const f of edG.files) {
    try { for (const q of parseTv(await fetchText(f.path), f.path.split("/").pop()).qs) { const k = edKey(q.q); where.set(k, [...(where.get(k) || []), f.label]); } } catch {}
  }
  for (const s of edG.sfuse.items) s.used = where.get(edKey(s.data.q)) || [];
}

const edSaveSfuse = () => edWrite(edSfusePath(edG.m), JSON.stringify({items: edG.sfuse.items.map(s => false ? {id: s.id, data: s.data} : s)}, null, 1));

async function edReadDoc(m, path, label) {
  let text = "";
  try { text = await fetchText(path); }
  catch (e) { if (!/File non trovato/.test(e?.message || "")) throw e; }
  return edDocFromText(m, path, label, text);
}
function edDocFromText(m, path, label, text, name = path.split("/").pop()) {
  const spec = ED_SPECS[m];
  const parsed = text.trim() ? spec.read(text, name) : {items: [], cats: []};
  const doc = {type: "file", path, name: label || fileShow(name.replace(/\.(txt|html?)$/i, "")), header: parsed.header || {}, converted: !!parsed.converted,
    comments: edSplitComments(text), totale: spec.kind === "single" && path === edTotalePath(m),
    items: parsed.items.map(d => ({id: edId(), data: d})), dirty: false};
  if (spec.pool) doc.cats = edCatsOf(parsed.cats, parsed.items);
  // Domande secche: la categoria di ogni domanda viene da "tutte le domande".
  if (spec.kind === "secche" && edG?.m === m) for (const it of doc.items) { const s = edG.sfuse.items.find(x => edKey(x.data.q) === edKey(it.data.q)); if (s) it.data.cat = s.data.cat || ""; }
  return doc;
}
const edEnsureCats = doc => { if (edSpec().pool) doc.cats = edCatsOf(doc.cats, doc.items.map(it => it.data)); };

/* ---------- Disegno ---------- */
function edHtml() {
  return `<section class="view ed">${edInnerHtml()}</section>`;
}

function edInnerHtml() {
  const inDoc = ed.view === "doc", tabDoc = inDoc && (ed.tab === "tutte" || (edCatGame(ed.m) && ed.tab === "bozze"));
  const top = `<div class="game-top">
      <div class="game-brand"><img class="game-logo" src="frugamesLogo.png" alt="Frugames">${edReturn || ed.view !== "home" ? "" : `<button class="plain-button" type="button" data-ed="area" data-a="">← Menù</button>`}
        ${edReturn ? `<button class="plain-button confirm" type="button" data-ed="backses">← Sessione</button>` : ""}
        ${ed.view !== "home" && !edReturn && !(aggBack && ed.view !== "agg") ? `<button class="plain-button" type="button" data-ed="${inDoc && !tabDoc ? "backgame" : "home"}">← ${inDoc && !tabDoc ? edEsc(gameTitle(ed.m)) : "Tutti i giochi"}</button>` : ""}
        ${aggBack && ed.view !== "agg" && !edReturn ? `<button class="plain-button confirm" type="button" data-ed="agg-list">← Risposte dinamiche</button>` : ""}</div>
      <div class="progress">✏️ Scrivi i quiz${testMode ? " · 🧪 cartella test" : ""}</div>
    </div>`;
  let body;
  if (!SERVED) body = `<div class="ed-empty">Per scrivere i quiz apri Frugames con <strong>Avvia Frugames.bat</strong>: aperto con doppio clic il browser non può salvare i file.</div>`;
  else if (ed.view === "home") body = edHomeHtml();
  else if (ed.view === "agg") body = aggHtml();
  else if (!edG || edG.m !== ed.m) body = `<div class="ed-empty">Carico…</div>`;
  else if (ed.view === "game") body = edGameHtml();
  else body = edDocHtml();
  const notes = `${edErr ? `<div class="ed-note is-error" role="alert">${edEsc(edErr)} <button type="button" data-ed="noteclose">✕</button></div>` : ""}
    ${edWarn.length ? `<div class="ed-note is-warn">${edWarn.map(edEsc).join("<br>")} <button type="button" data-ed="noteclose">✕</button></div>` : ""}
    ${edMsg ? `<div class="ed-note is-ok">${edEsc(edMsg)} <button type="button" data-ed="noteclose">✕</button></div>` : ""}`;
  return `${top}<div class="game-panel ed-panel" id="ed-main">${notes}${body}</div>${edForm ? edFormHtml() : ""}${edModal ? edModalHtml() : ""}`;
}

function edRender() {
  const section = activeView?.classList.contains("ed") ? activeView : null;
  if (!section || area !== "write") { if (area === "write") renderFull(1, false); return; }
  // Gli elenchi che scorrono restano dove erano.
  const keep = ["#ed-main", ".ed-form-body", ".ed-picklist", ".ed-board-wrap"].map(sel => { const el = activeView.querySelector(sel); return [sel, el ? el.scrollTop : 0, el ? el.scrollLeft : 0]; });
  section.innerHTML = edInnerHtml();
  for (const [sel, top, left] of keep) { const el = activeView.querySelector(sel); if (el) { el.scrollTop = top; el.scrollLeft = left; } }
}

function edHomeHtml() {
  const desc = m => false ? "Domande secche, categorie e quiz" : edCatGame(m) ? "Sfuse, bozze, quiz completi e gruppi"
    : ED_SPECS[m].kind === "single" ? "Sfuse, tutte le domande e gruppi" : "Sfuse, bozze e quiz completi";
  return `${aggButtonHtml()}<h2 class="ed-title">Quale gioco vuoi scrivere?</h2>
    <div class="tiles tiles--many ed-tiles" style="--tile-cols: 4; --many-cols: 5">${edGameOrder().map(m => `<button class="tile tile--active" type="button" data-ed="game" data-m="${m}">
        <span class="tile-icon" aria-hidden="true">${gameIcon(m)}</span><h2>${edEsc(gameTitle(m))}</h2><p class="ed-tile-desc"><span>${edEsc(desc(m))}</span><span class="ed-tile-ghost" aria-hidden="true">${edEsc((typeof menuGames !== "undefined" && menuGames.find(g => g.m === m)?.desc) || "")}</span></p><span class="tile-bottom">Apri ↗</span></button>`).join("")}</div>`;
}

/* ---------- Ricerca in tutte le domande del gioco (sfuse, bozze, quiz) ---------- */
let edSearch = null;   // {m, q, results: [{where, sum, sub, act, ds}]}
const edSearchBar = () => `<div class="ed-search">
    <input class="g3-input" type="search" id="ed-search" value="${edEsc(edSearch?.m === ed.m ? edSearch.q : "")}" placeholder="🔎 Cerca in tutte le domande del gioco: sfuse, bozze e quiz" autocomplete="off">
    <span class="ed-search-btns">${edSearchBtns()}</span>
  </div>`;
const edSearchBtns = () => edSearch?.m === ed.m ? `<button class="plain-button" type="button" data-ed="search-clear">✕ Chiudi la ricerca</button>` : "";
// Tutte le domande del gioco, con dove si trovano e come aprirle.
async function edAllItems() {
  const spec = edSpec(), m = ed.m, out = [];
  const where = (label, act, ds) => d => ({d, where: label, act, ds});
  edG.sfuse.items.forEach(s => out.push({d: s.data, where: spec.kind === "secche" ? (edOne(s.data.cat) ? "Categorie · " + edOne(s.data.cat) : "Domande secche") : "Sfuse", act: "sfusa-edit", ds: {id: s.id}}));
  for (const [i, b] of edG.bozze.entries()) {
    try { (await edReadBozza(b.path)).items.forEach(it => out.push(where("Bozza «" + b.name + "»", "open-bozza", {i: String(i)})(it.data))); } catch {}
  }
  if (spec.kind === "single") {
    try { (await edReadDoc(m, edTotalePath(m))).items.forEach(it => out.push(where(edCatGame(m) ? "Quiz completi" : "Tutte le domande", "tab", {t: "tutte"})(it.data))); } catch {}
  }
  const files = spec.kind === "groups" ? edG.completi.map((c, i) => [c, "open-file", i]) : spec.kind === "secche" || spec.kind === "single" ? edG.files.map((c, i) => [c, "open-qfile", i]) : [];
  if (m !== 7 && spec.kind !== "secche") for (const [c, act, i] of files) {
    try { (await edReadDoc(m, c.path, c.label)).items.forEach(it => out.push(where((spec.kind === "single" ? "Quiz «" : "") + c.label + (spec.kind === "single" ? "»" : ""), act, {i: String(i)})(it.data))); } catch {}
  }
  if (spec.kind === "secche") for (const [c, act, i] of files) {
    try { (await edReadDoc(m, c.path, c.label)).items.forEach(it => out.push(where("Quiz «" + c.label + "»", act, {i: String(i)})(it.data))); } catch {}
  }
  return out;
}
// Il testo di una domanda per la ricerca: tutti i suoi campi.
const edFlatText = d => edKey(JSON.stringify(d).replace(/"[a-zA-Z]+":/g, " "));
// Mentre scrivi le domande del gioco si leggono una volta sola (edSearchAll); qualsiasi altra azione le fa rileggere.
let edSearchAll = null, edSearchTimer = 0;
async function edRunSearch(q) {
  const k = edKey(q);
  if (!k) { edSearch = null; return; }
  const words = k.split(" ");
  if (edSearchAll?.m !== ed.m) edSearchAll = {m: ed.m, items: await edAllItems()};
  const all = edSearchAll.items;
  edSearch = {m: ed.m, q, results: all.filter(x => { const t = edFlatText(x.d); return words.every(w => t.includes(w)); }).slice(0, 300)};
}
function edSearchHtml() {
  const spec = edSpec(), r = edSearch.results;
  return `<p class="ed-help">${r.length ? `${r.length === 300 ? "Le prime 300" : r.length} ${r.length === 1 ? "domanda trovata" : "domande trovate"} per «${edEsc(edSearch.q)}».` : `Nessuna domanda trovata per «${edEsc(edSearch.q)}».`}</p>
    <div class="ed-cards">${r.map(x => { const sub = spec.sub ? spec.sub(x.d) : ""; return `<div class="ed-card ed-qcard">
        ${spec.points && edPts(x.d) !== null ? `<span class="ed-pts">${edPts(x.d)}</span>` : ""}
        <div class="ed-card-text"><strong>${edEsc(spec.sum(x.d) || "(vuota)")}</strong>${sub ? `<small>${edEsc(sub)}</small>` : ""}</div>
        ${edOne(x.d.cat) && spec.kind !== "secche" ? `<span class="ed-catlabel">${edEsc(x.d.cat)}</span>` : ""}
        <span class="ed-catlabel ed-where">${edEsc(x.where)}</span>
        <div class="ed-card-actions"><button class="plain-button" type="button" data-ed="search-open" data-act="${x.act}" ${Object.entries(x.ds).map(([a, v]) => `data-${a}="${edEsc(v)}"`).join(" ")}>Apri</button></div>
      </div>`; }).join("")}</div>`;
}
// Avviso dei doppioni: la stessa domanda (stesso testo principale) già scritta altrove nel gioco.
async function edFindDup(d, skip) {
  const spec = edSpec(), k = edKey(spec.sum(d));
  if (!k) return null;
  const all = await edAllItems();
  if (ed.view === "doc") ed.doc.items.forEach(it => all.push({d: it.data, where: "questo quiz"}));
  return all.find(x => x.d !== skip && edKey(spec.sum(x.d)) === k)?.where || null;
}

/* Schede di ogni gioco */
function edTabList(m) {
  const k = ED_SPECS[m].kind;
  if (k === "secche") return [["secche", "Domande secche"], ["categorie", "Categorie"], ["quiz", "Quiz"]];
  if (edCatGame(m)) return [["sfuse", "Domande sfuse"], ["bozze", "Bozza"], ["tutte", "Quiz completi"], ["quiz", "Gruppi"]];
  if (k === "single") return [["sfuse", "Domande sfuse"], ["tutte", "Tutte le domande"], ["quiz", "Gruppi"]];
  return [["sfuse", "Domande sfuse"], ["bozze", "Bozze"], ["completi", "Completi"]];
}
function edTabCount(t) {
  const g = edG;
  if (t === "sfuse") return g.sfuse.items.length;
  if (t === "secche") return g.sfuse.items.filter(s => !edOne(s.data.cat)).length;
  if (t === "categorie") return g.sfuse.items.filter(s => edOne(s.data.cat)).length;
  if (t === "bozze") return edCatGame(g.m) ? (g.bozze[0]?.cats.length || 0) : g.bozze.length;
  if (t === "cats") return g.reg.length;
  if (t === "tutte") return g.total;
  if (t === "quiz") return g.files.length;
  return g.completi.length;
}
const edTabsHtml = () => `<h2 class="ed-title">${edEsc(gameTitle(ed.m))}</h2>
  <div class="ed-tabs">${edTabList(ed.m).map(([t, label]) => `<button type="button" class="ed-tab ${ed.tab === t ? "is-on" : ""}" data-ed="tab" data-t="${t}">${label} <small>${edTabCount(t)}</small></button>`).join("")}</div>`;

const edUsedHtml = (used, prefix = "Usata in:") => used?.length ? `<div class="ed-used">${edEsc(prefix)} ${used.map(u => `<span>${edEsc(u)}</span>`).join("")}</div>` : "";

// Una domanda in un elenco (sfuse, finestre "Aggiungi", categorie di una bozza).
function edQCard(x, o, showCat) {
  const spec = edSpec(), d = x.data, sub = spec.sub ? spec.sub(d) : "", p = edPts(d);
  return `<div class="ed-card ed-qcard">
      ${o.sel ? `<input type="checkbox" class="ed-pickbox" data-ed="${o.selKind}" data-ids="${edEsc(x.id)}" ${o.sel.has(x.id) ? "checked" : ""} aria-label="Seleziona">` : ""}
      ${spec.points ? `<span class="ed-pts ${p === null ? "is-empty" : ""}">${p ?? "–"}</span>` : ""}
      <div class="ed-card-text"><strong>${edEsc(spec.sum(d) || "(vuota)")}</strong>${sub ? `<small>${edEsc(sub)}</small>` : ""}</div>
      ${showCat ? `<span class="ed-catlabel">${edEsc(edOne(d.cat) || o.noCat || "Senza categoria")}</span>` : ""}
      ${o.actions ? `<div class="ed-card-actions">${o.actions(x)}</div>` : ""}
      ${edUsedHtml(x.used, o.usedPrefix)}
    </div>`;
}

function edFilterBar(o) {
  const seg = (k, opts) => `<span class="ed-seg">${opts.map(([v, l]) => `<button type="button" class="${String(edView[k]) === String(v) ? "is-on" : ""}" data-ed="view" data-k="${k}" data-v="${v}">${l}</button>`).join("")}</span>`;
  return `<div class="ed-viewbar">
      ${o.groups ? seg("flat", [[false, "Per categoria"], [true, "Tutte in elenco"]]) : ""}
      ${seg("filter", [["all", "Tutte"], ["free", o.freeLabel || "Non usate"], ["used", o.usedLabel || "Già usate"]])}
      ${o.points ? `<button type="button" class="plain-button ed-small" data-ed="emptyfirst">${edView.emptyFirst ? "Senza punti: in cima" : "Senza punti: in fondo"}</button>` : ""}
    </div>`;
}
// «Seleziona tutte» / «Deseleziona tutte»: valgono per quelle che si vedono con il filtro scelto.
const edAllBtns = (o, shown) => o.sel && shown.length ? `<div class="ed-toolbar ed-selall">
    <button class="plain-button ed-small" type="button" data-ed="${o.selKind}" data-v="1" data-ids="${edEsc(shown.map(x => x.id).join(","))}">☑ Seleziona tutte</button>
    <button class="plain-button ed-small" type="button" data-ed="${o.selKind}" data-v="0" data-ids="${edEsc(shown.map(x => x.id).join(","))}">☐ Deseleziona tutte</button></div>` : "";
const edFiltered = list => list.filter(x => edView.filter === "all" || (edView.filter === "used") === !!x.used?.length);

// Raggruppate per categoria (in ordine alfabetico; "senza categoria" in fondo), dentro in ordine di punti.
function edPoolGroups(list, noCat = "Senza categoria") {
  const map = new Map();
  for (const x of list) {
    const name = edOne(x.data.cat), k = edKey(name);
    if (!map.has(k)) map.set(k, {key: k, name: name || noCat, items: []});
    map.get(k).items.push(x);
  }
  const pts = edSpec().points;
  return [...map.values()].sort((a, b) => (a.key === "") - (b.key === "") || edCatCmp(a.name, b.name))
    .map(g => ({...g, items: pts ? edSortPts(g.items) : g.items}));
}

// Elenco di domande con categoria: per categoria (si possono chiudere e selezionare intere) o tutte in fila.
function edPoolHtml(list, o) {
  const spec = edSpec(), shown = edFiltered(list);
  let bar = edFilterBar({groups: true, points: spec.points, freeLabel: o.freeLabel, usedLabel: o.usedLabel});
  if (!shown.length) return bar + `<div class="ed-empty">${edEsc(list.length ? "Nessuna domanda con questo filtro." : o.empty)}</div>`;
  const groups = edPoolGroups(shown, o.noCat);
  bar += edAllBtns(o, shown);
  if (edView.flat) return bar + `<div class="ed-cards">${groups.flatMap(g => g.items).map(x => edQCard(x, o, true)).join("")}</div>`;
  return bar + groups.map(g => {
    const fk = (o.fold || "") + g.key, closed = !edView.open.has(fk), ids = g.items.map(x => x.id);
    const all = o.sel && ids.every(id => o.sel.has(id)), nUsed = g.items.filter(x => x.used?.length).length;
    return `<section class="ed-catbox">
        <div class="ed-cathead">
          ${o.sel ? `<input type="checkbox" class="ed-pickbox" data-ed="${o.selKind}" data-ids="${edEsc(ids.join(","))}" ${all ? "checked" : ""} aria-label="Seleziona tutta la categoria">` : ""}
          <button type="button" class="ed-catname" data-ed="fold" data-k="${edEsc(fk)}">${closed ? "▸" : "▾"} ${edEsc(g.name)}</button>
          <small>${g.items.length} ${g.items.length === 1 ? "domanda" : "domande"}${nUsed ? ` · ${nUsed} ${edEsc(o.usedShort || "già usate")}` : ""}</small>
        </div>
        ${closed ? "" : `<div class="ed-cards">${g.items.map(x => edQCard(x, o, false)).join("")}</div>`}
      </section>`;
  }).join("");
}

function edFlatHtml(list, o) {
  const shown = o.noFilter ? list : edFiltered(list);
  return (o.noFilter ? "" : edFilterBar({freeLabel: o.freeLabel, usedLabel: o.usedLabel})) + edAllBtns(o, shown) + (shown.length
    ? `<div class="ed-cards">${shown.map(x => edQCard(x, o, false)).join("")}</div>`
    : `<div class="ed-empty">${edEsc(list.length ? "Nessuna con questo filtro." : o.empty)}</div>`);
}

// «Scarica il modello» e «Importa un file»: per scrivere i quiz fuori dall'app e poi caricarli.
const edCanImport = m => ED_SPECS[m].kind === "groups" || (ED_SPECS[m].kind === "single" && !ED_SPECS[m].pool);
function edFilesBar() {
  const m = ed.m;
  return `<div class="ed-toolbar ed-filesbar">
      <button class="plain-button ed-small" type="button" data-ed="tpl-down">⬇ Scarica il modello (.txt)</button>
      ${edCanImport(m) ? `<label class="plain-button ed-small ed-upload">⬆ Importa un file${m === 4 ? " (.txt o .html di JeopardyLabs)" : " (.txt)"}<input type="file" accept="${m === 4 ? ".txt,.html,.htm" : ".txt"}" data-edimport hidden></label>` : ""}
    </div>`;
}

async function edDownloadTemplate(m) {
  let text = null;
  for (const root of [dataRoot(), "quiz"]) { try { text = await fetchText(root + "/" + ED_SPECS[m].dir + "/TEMPLATE.txt"); break; } catch {} }
  if (text === null) throw new Error("Modello non trovato.");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + text.replace(/^\uFEFF/, "").replace(/\r?\n/g, "\r\n")], {type: "text/plain;charset=utf-8"}));
  a.download = "Modello " + gameTitle(m).replace(/[\\/:*?"<>|]/g, "") + ".txt";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  edMsg = "Modello scaricato: «" + a.download + "». Scrivi le domande seguendo le righe che iniziano con #, poi «⬆ Importa un file».";
}

// Un file scritto fuori dall'app (o un Jeopardy salvato da JeopardyLabs) diventa un quiz completo / un gruppo in .txt.
async function edImportFile(file) {
  const m = ed.m, spec = ED_SPECS[m];
  if (!edCanImport(m)) throw new Error("Per questo gioco l'importazione non c'è.");
  if (file.size > 2e6) throw new Error("File troppo grande.");
  const html = /\.html?$/i.test(file.name);
  if (html && m !== 4) throw new Error("Si possono importare solo file .txt.");
  const text = await file.text();
  const probe = edDocFromText(m, "x.txt", "", text, file.name);
  const n = fileShow(edFileName((html && probe.header.title) || file.name.replace(/\.(txt|html?)$/i, "")));
  if (!n) throw new Error("Il file non ha un nome valido.");
  if (!probe.items.length) throw new Error("Nel file non ho trovato domande: segui il modello.");
  const groups = spec.kind === "groups", path = edBase(m) + (groups ? "/" : "/selezioni/") + edFileName(n) + ".txt";
  if ((groups ? edG.completi : edG.files).some(c => c.path.toLowerCase() === path.toLowerCase()) && !await fruConfirm(`C'è già «${n}». Sostituirlo?`)) return;
  const doc = {...probe, path, name: n, converted: false, comments: html ? "" : probe.comments, totale: false, dirty: true};
  const prev = ed;
  ed = {view: "doc", m, tab: groups ? "completi" : "quiz", doc};
  try { await edSaveDoc(); } catch (e) { ed = prev; throw e; }
  const msg = `Importato «${n}» (${doc.items.length} ${doc.items.length === 1 ? edUnit(m) : "elementi"}).` + (edMsg || "").replace(/^Salvato\./, ""), warn = edWarn;
  await edGo({view: "doc", m, tab: ed.tab, doc, reload: true});
  edMsg = msg; edWarn = warn;
}

function edGameHtml() {
  return edTabsHtml() + edSearchBar() + edFilesBar() + `<div class="ed-game-body">${edGameBody()}</div>`;
}
function edGameBody() {
  const t = ed.tab;
  if (edSearch?.m === ed.m) return edSearchHtml();
  if (t === "sfuse") return edSfuseHtml();
  if (t === "bozze") return edBozzeHtml();
  if (t === "quiz") return edFilesHtml();
  if (t === "cats") return edRegHtml();
  if (t === "secche" || t === "categorie") return edSeccheHtml(t === "categorie");
  return edCompletiHtml();
}

function edSfuseHtml() {
  const spec = edSpec(), m = ed.m, single = spec.kind === "single" && !spec.pool;
  const help = single ? "Le idee da validare, anche non finite. Quando una è pronta la sposti in «Tutte le domande» e sparisce da qui."
    : "Le idee da validare. Da qui le copi in una bozza (anche una domanda alla volta, scegliendo la categoria): restano anche qui, segnate con la bozza o il quiz in cui sono finite.";
  const toolbar = `<div class="ed-toolbar">
      <button class="plain-button confirm" type="button" data-ed="sfusa-new">+ ${edEsc(edNew(m))}</button>
      ${single ? `<button class="plain-button" type="button" data-ed="totutte" ${edSel.size ? "" : "disabled"}>→ Tutte le domande (${edSel.size})</button>`
        : `<button class="plain-button" type="button" data-ed="tobozza" ${edSel.size ? "" : "disabled"}>Copia le selezionate in una bozza (${edSel.size})</button>`}
      ${edSel.size ? `<button class="plain-button" type="button" data-ed="selnone">Deseleziona</button>` : ""}
      ${spec.catReg && edReg().length ? `<span class="ed-spacer"></span><button class="plain-button" type="button" data-ed="reg-pick">🏷️ Rinomina una categoria</button>` : ""}
    </div>`;
  const actions = x => `<button class="plain-button" type="button" data-ed="sfusa-edit" data-id="${x.id}">Modifica</button>
      ${m === 1 ? `<button class="plain-button" type="button" data-ed="prova-one" data-id="${x.id}">▶ Prova</button>` : ""}
      ${single ? `<button class="plain-button" type="button" data-ed="totutte" data-id="${x.id}">→ Tutte</button>` : `<button class="plain-button" type="button" data-ed="tobozza" data-id="${x.id}">→ Bozza</button>`}
      <button class="plain-button ed-del" type="button" data-ed="sfusa-del" data-id="${x.id}" aria-label="Elimina">🗑</button>`;
  const list = edG.sfuse.items.map(s => ({id: s.id, data: s.data, used: s.used}));
  // Domande spostate in Tutte prima che «→ Tutte» le togliesse da qui.
  const old = single ? list.filter(x => x.used?.includes("Tutte le domande")).length : 0;
  const cleanBtn = old ? `<div class="ed-toolbar"><button class="plain-button" type="button" data-ed="sfuse-clean">🧹 Togli le ${old} già in «Tutte le domande»</button></div>` : "";
  const o = {sel: edSel, selKind: "sel", actions, fold: "s:", noFilter: single, empty: `Nessuna domanda sfusa. Inizia con «+ ${edNew(m)}».`,
    freeLabel: single ? "Non ancora in Tutte" : "Non usate", usedLabel: single ? "Già in Tutte o in un quiz" : "Già in bozza o quiz", usedShort: "già usate"};
  return `<p class="ed-help">${help}</p>` + toolbar + cleanBtn + (spec.pool ? edPoolHtml(list, o) : edFlatHtml(list, o));
}

// Domande secche: quelle senza categoria, o quelle divise per categoria.
function edSeccheHtml(withCat) {
  const list = edG.sfuse.items.filter(s => !!edOne(s.data.cat) === withCat).map(s => ({id: s.id, data: s.data, used: s.used}));
  const actions = x => `<button class="plain-button" type="button" data-ed="sfusa-edit" data-id="${x.id}">Modifica</button>
      <button class="plain-button ed-del" type="button" data-ed="sfusa-del" data-id="${x.id}" aria-label="Elimina">🗑</button>`;
  const o = {actions, fold: "c:", usedPrefix: "Nei quiz:", freeLabel: "In nessun quiz", usedLabel: "Già in un quiz", usedShort: "già in un quiz",
    empty: withCat ? "Nessuna domanda con categoria." : "Nessuna domanda secca."};
  return `<p class="ed-help">${withCat ? "Le domande divise per categoria: nei quiz puoi aggiungere una categoria intera o solo alcune domande." : "Le domande senza categoria."} Le metti nei quiz dalla scheda «Quiz».</p>
    <div class="ed-toolbar"><button class="plain-button confirm" type="button" data-ed="sfusa-new">+ ${withCat ? "Nuova domanda" : "Nuova domanda secca"}</button></div>`
    + (withCat ? edPoolHtml(list, o) : edFlatHtml(list, o));
}

function edBozzeHtml() {
  const spec = edSpec(), g = edG;
  const help = spec.pool ? `Qui componi ${ed.m === 4 ? "i tabelloni" : "le categorie"}. In bozza una categoria può avere quante domande vuoi; per confermarla ne servono esattamente ${spec.need}.`
    : "Qui componi i quiz. Quando una bozza è pronta, «Conferma bozza» la porta nei completi.";
  return `<p class="ed-help">${help}</p>
    <div class="ed-toolbar"><button class="plain-button confirm" type="button" data-ed="bozza-new">+ Nuova bozza</button><span class="ed-spacer"></span>${g.bozze.length > 1 ? fruOrderHtml() : ""}</div>
    <div class="ed-cards">${g.bozze.length ? fruSort(g.bozze.map((b, i) => [b, i]), ([b]) => b.name).map(([b, i]) => `<div class="ed-card">
        <span class="ed-num">📝</span>
        <div class="ed-card-text"><strong>${edEsc(b.name)}</strong><small>${b.broken ? "file non leggibile" : spec.pool
          ? `${b.count} ${b.count === 1 ? "domanda" : "domande"}${b.cats.length ? " · " + b.cats.join(", ") : ""}` : b.count + " " + (b.count === 1 ? edUnit(ed.m) : "elementi")}</small></div>
        <div class="ed-card-actions"><button class="plain-button confirm" type="button" data-ed="open-bozza" data-i="${i}">Apri</button>
          <button class="plain-button" type="button" data-ed="bozza-rename" data-i="${i}">✎ Rinomina</button>
          <button class="plain-button ed-del" type="button" data-ed="bozza-del" data-i="${i}" aria-label="Elimina">🗑</button></div>
      </div>`).join("") : `<div class="ed-empty">Nessuna bozza.</div>`}</div>`;
}

function edCompletiHtml() {
  const g = edG, groups = [...new Set(g.completi.map(c => c.group || ""))];
  return `<p class="ed-help">I quiz pronti da giocare. Puoi modificarli e risalvarli.</p>
    ${g.completi.length > 1 ? `<div class="ed-toolbar"><span class="ed-spacer"></span>${fruOrderHtml()}</div>` : ""}
    ${groups.map(gr => `${gr ? `<h3 class="ed-group">${edEsc(gr)}</h3>` : ""}<div class="ed-cards">${fruSort(g.completi.map((c, i) => [c, i]), ([c]) => c.label).map(([c, i]) => (c.group || "") !== gr ? "" : `<div class="ed-card">
        <span class="ed-num">✅</span>
        <div class="ed-card-text"><strong>${edEsc(c.label)}</strong><small>${edEsc(c.path.replace(dataRoot() + "/", ""))}</small></div>
        <div class="ed-card-actions"><button class="plain-button confirm" type="button" data-ed="open-file" data-i="${i}">Apri</button>
          <button class="plain-button ed-del" type="button" data-ed="file-del" data-i="${i}" aria-label="Elimina">🗑</button></div>
      </div>`).join("")}</div>`).join("") || `<div class="ed-empty">Nessun quiz completo.</div>`}`;
}

// Jeopardy: l'elenco delle categorie, da creare, rinominare ed eliminare.
function edRegHtml() {
  const n = new Map();
  for (const s of edG.sfuse.items) { const k = edKey(s.data.cat); n.set(k, (n.get(k) || 0) + 1); }
  return `<p class="ed-help">Le categorie del Jeopardy, in ordine alfabetico («Cultura generale» sempre per prima): sono quelle che scegli quando scrivi una domanda o aggiungi una categoria a una bozza. Ogni nome è unico (maiuscole e minuscole non contano). Rinominando o eliminando una categoria cambiano le sfuse e le bozze; i Jeopardy completi restano come sono. Il Bonanza non è qui: lo trovi sempre nelle bozze.</p>
    <div class="ed-toolbar"><button class="plain-button confirm" type="button" data-ed="reg-new">+ Nuova categoria</button></div>
    <div class="ed-cards">${edReg().map((c, i) => `<div class="ed-card">
        <span class="ed-num">🏷️</span>
        <div class="ed-card-text"><strong>${edEsc(c)}</strong><small>${n.get(edKey(c)) || 0} sfuse</small></div>
        <div class="ed-card-actions"><button class="plain-button" type="button" data-ed="reg-rename" data-i="${i}">✎ Rinomina</button>
          <button class="plain-button ed-del" type="button" data-ed="reg-del" data-i="${i}" aria-label="Elimina">🗑</button></div>
      </div>`).join("") || `<div class="ed-empty">Nessuna categoria.</div>`}</div>`;
}

// Gruppi (giochi con un file solo e Categorie) e quiz (Domande secche).
function edFilesHtml() {
  const m = ed.m, partite = edCatGame(m);
  const help = false ? "I quiz da giocare. In ognuno scegli categorie intere o singole domande. Togliere una domanda da un quiz non la toglie dalle altre schede; una domanda nuova scritta in un quiz finisce anche lì."
    : partite ? "I gruppi: per ognuno scegli quali quiz completi giocare. Quando avvii il gioco scegli se giocarli tutti o un gruppo."
    : "I gruppi: scelte di domande da giocare da sole. Quando avvii il gioco scegli se giocare tutte le domande o un gruppo.";
  return `<p class="ed-help">${help}</p>
    <div class="ed-toolbar"><button class="plain-button confirm" type="button" data-ed="sel-new">+ ${false ? "Nuovo quiz" : "Nuovo gruppo"}</button><span class="ed-spacer"></span>${edG.files.length > 1 ? fruOrderHtml() : ""}</div>
    <div class="ed-cards">${edG.files.length ? fruSort(edG.files.map((c, i) => [c, i]), ([c]) => c.label).map(([c, i]) => `<div class="ed-card">
        <span class="ed-num">${false ? "✅" : "🎯"}</span>
        <div class="ed-card-text"><strong>${edEsc(c.label)}</strong><small>${edEsc(c.path.replace(dataRoot() + "/", ""))}</small></div>
        <div class="ed-card-actions"><button class="plain-button confirm" type="button" data-ed="open-qfile" data-i="${i}">Apri</button>
          <button class="plain-button ed-del" type="button" data-ed="qfile-del" data-i="${i}" aria-label="Elimina">🗑</button></div>
      </div>`).join("") : `<div class="ed-empty">${false ? "Nessun quiz ancora." : "Nessun gruppo ancora."}</div>`}</div>`;
}

function edItemCard(spec, d, i, actions, extra = "", after = "") {
  const sub = spec.sub ? spec.sub(d) : "";
  return `<div class="ed-card">
      ${extra}
      <span class="ed-num">${i + 1}</span>
      <div class="ed-card-text"><strong>${edEsc(spec.sum(d) || "(vuota)")}</strong>${sub ? `<small>${edEsc(sub)}</small>` : ""}</div>
      <div class="ed-card-actions">${actions}</div>
      ${after}
    </div>`;
}

const edRenameBtn = doc => doc.type === "bozza" ? ` <button class="plain-button ed-small" type="button" data-ed="bozza-rename">✎ Rinomina</button>` : "";
const edDirtyHtml = doc => doc.type !== "bozza" && doc.dirty ? ` <small class="ed-dirty">modifiche non salvate</small>` : "";
const edSaveBtn = doc => doc.type === "bozza" ? (edCatGame(ed.m) ? "" : `<button class="plain-button confirm" type="button" data-ed="bozza-confirm">✔ Conferma bozza</button>`)
  : doc.totale && !doc.dirty ? "" : `<button class="plain-button confirm" type="button" data-ed="doc-save" ${doc.dirty ? "" : "disabled"}>💾 Salva</button>`;
const edBoardToggle = () => `<span class="ed-seg"><button type="button" class="${edView.board ? "" : "is-on"}" data-ed="view" data-k="board" data-v="false">☰ Elenco</button><button type="button" class="${edView.board ? "is-on" : ""}" data-ed="view" data-k="board" data-v="true">▦ Tabellone</button></span>`;

function edDocHtml() {
  const spec = edSpec(), doc = ed.doc, m = ed.m, isBozza = doc.type === "bozza";
  if (doc.partita) return edPartitaHtml();
  if (spec.pool) return edPoolDocHtml();
  const board = spec.board && edView.board;
  const headerFields = (spec.header || []).filter(f => !(board && f.list)).map(f => edFieldHtml(f, doc.header[f.k], "", `data-h="${f.k}"`)).join("");
  const title = doc.totale ? edTabsHtml() : `<h2 class="ed-title">${isBozza ? "📝 Bozza" : "✅"} ${edEsc(doc.name)}${edDirtyHtml(doc)}${edRenameBtn(doc)}</h2>`;
  const help = isBozza ? "La bozza si salva da sola. Le domande nuove scritte qui vanno anche nelle sfuse."
    : doc.totale ? `Tutte le domande del gioco. Ogni modifica si salva da sola.${doc.dirty ? " <b>Non salvata: premi «Salva».</b>" : ""}`
    : false ? "«Togli» toglie la domanda solo da questo quiz. Le domande nuove scritte qui finiscono anche in «Domande secche» o «Categorie». Ricordati di salvare."
    : spec.kind === "single" ? "Gruppo: le domande nuove scritte qui finiscono anche in «Tutte le domande» quando salvi. Ricordati di salvare."
    : "Quiz completo. Ricordati di salvare.";
  const actions = (it, i) => `<button class="plain-button" type="button" data-ed="item-edit" data-i="${i}">Modifica</button>
     ${m === 1 ? `<button class="plain-button" type="button" data-ed="prova-one" data-i="${i}">▶ Prova</button>` : ""}
     <button class="plain-button" type="button" data-ed="item-move" data-i="${i}" data-d="-1" ${i ? "" : "disabled"} aria-label="Sposta su">↑</button>
     <button class="plain-button" type="button" data-ed="item-move" data-i="${i}" data-d="1" ${i < doc.items.length - 1 ? "" : "disabled"} aria-label="Sposta giù">↓</button>
     <button class="plain-button ed-del" type="button" data-ed="item-del" data-i="${i}" aria-label="Togli">🗑</button>`;
  return `${title}
    <p class="ed-help">${help}${doc.converted ? " Questo file viene da JeopardyLabs: salvandolo diventa un .txt e si perdono immagini e formattazione." : ""}</p>
    ${headerFields ? `<div class="ed-header">${headerFields}</div>` : ""}
    <div class="ed-toolbar">
      <button class="plain-button" type="button" data-ed="item-new">+ ${edEsc(false ? "Nuova domanda" : edNew(m))}</button>
      ${false ? `<button class="plain-button" type="button" data-ed="cats-pick">+ Categorie intere</button>
          <button class="plain-button" type="button" data-ed="pick" data-src="sfuse">+ Scegli le domande</button>`
        : `<button class="plain-button" type="button" data-ed="pick" data-src="sfuse">Aggiungi dalle sfuse</button>`}
      ${spec.kind === "single" && !doc.totale ? `<button class="plain-button" type="button" data-ed="pick" data-src="totale">Aggiungi da tutte le domande</button>` : ""}
      ${spec.board ? edBoardToggle() : ""}
      <span class="ed-spacer"></span>
      ${isBozza && spec.board ? `<button class="plain-button" type="button" data-ed="prova">▶ Prova</button>` : ""}
      ${edSaveBtn(doc)}
    </div>
    ${board ? edLgBoardHtml(doc) : `<div class="ed-cards">${doc.items.length ? doc.items.map((it, i) => edItemCard(spec, it.data, i, actions(it, i))).join("")
      : `<div class="ed-empty">Ancora vuota: aggiungi dalle sfuse o scrivi ${edFem(m) ? "una" : "un"} ${edEsc(edUnit(m))} nuov${edFem(m) ? "a" : "o"}.</div>`}</div>`}`;
}

// Jeopardy e Categorie: bozze e file divisi per categoria.
function edPoolDocHtml() {
  const spec = edSpec(), doc = ed.doc, isBozza = doc.type === "bozza";
  edEnsureCats(doc);
  const board = spec.board && edView.board;
  const headerFields = (spec.header || []).map(f => edFieldHtml(f, doc.header[f.k], "", `data-h="${f.k}"`)).join("");
  const title = doc.totale || (isBozza && edCatGame(ed.m)) ? edTabsHtml() : `<h2 class="ed-title">${isBozza ? "📝 Bozza" : "✅"} ${edEsc(doc.name)}${edDirtyHtml(doc)}${edRenameBtn(doc)}</h2>`;
  const help = isBozza && edCatGame(ed.m) ? `Tutte le categorie da finire, in una bozza sola che si salva da sola. Una categoria può avere quante domande vuoi: quando una ha ${edNeedTxt(spec)} la porti in «Categorie complete» con il suo «✔ Conferma». Le domande nuove scritte qui vanno anche nelle sfuse.`
    : isBozza ? `La bozza si salva da sola. Ogni categoria può avere quante domande vuoi, ma per confermare la bozza ne servono esattamente ${spec.need} per categoria. Le domande nuove scritte qui vanno anche nelle sfuse.`
    : doc.totale ? `I quiz completi${spec.need ? ` (${spec.need} domande)` : ""} che si giocano.${doc.dirty ? " <b>Ricordati di salvare.</b>" : ""}` : "Ricordati di salvare.";
  return `${title}
    <p class="ed-help">${help}${doc.converted ? " Questo file viene da JeopardyLabs: salvandolo diventa un .txt e si perdono immagini e formattazione." : ""}</p>
    ${headerFields ? `<div class="ed-header">${headerFields}</div>` : ""}
    <div class="ed-toolbar">
      <button class="plain-button" type="button" data-ed="item-new">+ Nuova domanda</button>
      <button class="plain-button" type="button" data-ed="pick" data-src="sfuse">Aggiungi dalle sfuse</button>
      <button class="plain-button" type="button" data-ed="cat-new">+ Categoria</button>
      ${spec.board ? edBoardToggle() : ""}
      ${spec.points && !board ? `<button type="button" class="plain-button ed-small" data-ed="emptyfirst">${edView.emptyFirst ? "Senza punti: in cima" : "Senza punti: in fondo"}</button>` : ""}
      <span class="ed-spacer"></span>
      ${isBozza && spec.board ? `<button class="plain-button" type="button" data-ed="prova">▶ Prova</button>` : ""}
      ${edSaveBtn(doc)}
    </div>
    ${board ? edJpBoardHtml(doc) : edPoolSectionsHtml(doc)}`;
}

function edPoolSectionsHtml(doc) {
  const spec = edSpec(), side = !!spec.board;
  if (!doc.cats.length) return `<div class="ed-empty">Ancora vuota: aggiungi una categoria, scrivi una domanda o prendila dalle sfuse.</div>`;
  const actions = x => `<button class="plain-button" type="button" data-ed="item-edit" data-id="${x.id}">Modifica</button>
      <button class="plain-button ed-del" type="button" data-ed="item-del" data-id="${x.id}" aria-label="Togli">🗑</button>`;
  return doc.cats.map((c, ci) => {
    const its = doc.items.filter(it => edKey(it.data.cat) === edKey(c)), list = spec.points ? edSortPts(its) : its;
    const n = its.length, fk = "d:" + edKey(c), closed = !edView.open.has(fk);
    return `<section class="ed-catbox">
        <div class="ed-cathead">
          <button type="button" class="ed-catname" data-ed="fold" data-k="${edEsc(fk)}">${closed ? "▸" : "▾"} ${edEsc(c)}</button>
          <span class="ed-count ${spec.need ? (n === spec.need ? "is-ok" : n > spec.need ? "is-over" : "") : ""}">${spec.need ? `${n} / ${spec.need}` : n}</span>
          ${spec.bonanza && edIsBonanza(c) ? `<small>domande prese dalle altre categorie</small>` : ""}
          <span class="ed-spacer"></span>
          ${doc.type === "bozza" && edCatGame(ed.m) ? `<button class="plain-button ed-small confirm" type="button" data-ed="cat-confirm" data-cat="${ci}" ${edNeedOk(spec, n) ? "" : `disabled title="Serve ${edNeedTxt(spec)}"`}>✔ Conferma</button>` : ""}
          <button class="plain-button ed-small" type="button" data-ed="item-new" data-cat="${ci}">+ Domanda</button>
          <button class="plain-button ed-small" type="button" data-ed="cat-rename" data-cat="${ci}">✎ Rinomina</button>
          <button class="plain-button ed-small" type="button" data-ed="cat-move" data-cat="${ci}" data-d="-1" ${ci ? "" : "disabled"} aria-label="Sposta prima">${side ? "←" : "↑"}</button>
          <button class="plain-button ed-small" type="button" data-ed="cat-move" data-cat="${ci}" data-d="1" ${ci < doc.cats.length - 1 ? "" : "disabled"} aria-label="Sposta dopo">${side ? "→" : "↓"}</button>
          <button class="plain-button ed-small ed-del" type="button" data-ed="cat-del" data-cat="${ci}" aria-label="Elimina la categoria">🗑</button>
        </div>
        ${closed ? "" : n ? `<div class="ed-cards">${list.map(it => edQCard({id: it.id, data: it.data}, {actions}, false)).join("")}</div>` : `<div class="ed-empty ed-empty--small">Nessuna domanda in questa categoria.</div>`}
      </section>`;
  }).join("");
}

// Il tabellone del Jeopardy, come su JeopardyLabs: clic su una casella per scriverla, sul nome per rinominare la categoria.
function edJpBoardHtml(doc) {
  const spec = edSpec(), cats = doc.cats;
  const cols = cats.map(c => edSortPts(doc.items.filter(it => edKey(it.data.cat) === edKey(c)), x => x.data, false));
  const rows = Math.max(spec.need, ...cols.map(l => l.length));
  let html = cats.map((c, ci) => `<button type="button" class="ed-bhead ${cols[ci].length === spec.need ? "is-ok" : cols[ci].length > spec.need ? "is-over" : ""}" data-ed="cat-rename" data-cat="${ci}" title="Rinomina la categoria">${edEsc(c)}<small>${cols[ci].length} / ${spec.need}</small></button>`).join("")
    + `<button type="button" class="ed-bhead is-add" data-ed="cat-new">+ Categoria</button>`;
  for (let r = 0; r < rows; r++) {
    html += cols.map((l, ci) => {
      const it = l[r];
      return it ? `<button type="button" class="ed-bcell" data-ed="item-edit" data-id="${it.id}"><b>${edPts(it.data) ?? "–"}</b><span>${edEsc(edOne(it.data.q).slice(0, 110) || "(vuota)")}</span>${edIsBonanza(cats[ci]) && edOne(it.data.src) ? `<em>${edEsc(it.data.src)}</em>` : ""}</button>`
        : `<button type="button" class="ed-bcell is-add" data-ed="item-new" data-cat="${ci}" data-pts="${(r + 1) * 100}">+ ${(r + 1) * 100}</button>`;
    }).join("") + `<div></div>`;
  }
  return `<div class="ed-board-wrap"><div class="ed-board" style="grid-template-columns: ${cats.length ? `repeat(${cats.length}, minmax(150px, 1fr)) ` : ""}120px">${html}</div></div>`;
}

// La griglia del Logic puzzle: clic su una cella per scriverla; righe e colonne con il loro nome.
function edLgBoardHtml(doc) {
  const byCell = new Map(doc.items.map(it => [edOne(it.data.cell).toUpperCase(), it]));
  const rn = edLgNames(doc.header.rows), cn = edLgNames(doc.header.cols);
  let maxR = 0, maxC = 0;
  for (const id of byCell.keys()) { const m = id.match(/^([A-Z])(\d{1,2})$/); if (m) { maxC = Math.max(maxC, m[1].charCodeAt(0) - 64); maxR = Math.max(maxR, Number(m[2])); } }
  const R = Math.min(99, Math.max(3, maxR, rn.length) + 1), C = Math.min(26, Math.max(3, maxC, cn.length) + 1);
  const start = edOne(doc.header.start).toUpperCase();
  let html = `<div class="ed-lghead ed-lgcorner"></div>`;
  for (let c = 0; c < C; c++) html += `<div class="ed-lghead"><b>${String.fromCharCode(65 + c)}</b><input class="g3-input" data-lgname="cols" data-i="${c}" value="${edEsc(cn[c] || "")}" placeholder="nome" autocomplete="off"></div>`;
  for (let r = 1; r <= R; r++) {
    html += `<div class="ed-lghead"><b>${r}</b><input class="g3-input" data-lgname="rows" data-i="${r - 1}" value="${edEsc(rn[r - 1] || "")}" placeholder="nome" autocomplete="off"></div>`;
    for (let c = 0; c < C; c++) {
      const id = String.fromCharCode(65 + c) + r, it = byCell.get(id);
      html += it ? `<button type="button" class="ed-bcell ed-lgcell ${start === id ? "is-start" : ""}" data-ed="item-edit" data-id="${it.id}"><b>${id}${start === id ? " ★" : ""}</b><span>${edEsc((it.data.answers || "").split("/")[0].trim() || "(senza nome)")}</span>${it.data.clue ? `<em>${edEsc(edOne(it.data.clue).slice(0, 70))}</em>` : ""}</button>`
        : `<button type="button" class="ed-bcell is-add" data-ed="item-new" data-cell="${id}">+ ${id}</button>`;
    }
  }
  return `<p class="ed-help">Clic su una cella per scriverla. I nomi di righe e colonne servono a te: nel gioco si vedono solo in modalità test. La ★ è la cella già scoperta all'inizio.</p>
    <div class="ed-board-wrap"><div class="ed-board ed-lgboard" style="grid-template-columns: 120px repeat(${C}, minmax(120px, 1fr))">${html}</div></div>`;
}

// Categorie: una partita è una scelta di categorie complete.
function edPartitaHtml() {
  const doc = ed.doc, src = doc.source, srcDatas = src.items.map(it => it.data), own = doc.items.map(it => it.data);
  const all = src.cats.map(c => ({name: c, n: edInCat(srcDatas, c).length, inTot: true}));
  for (const c of doc.cats) if (!all.some(x => edKey(x.name) === edKey(c))) all.push({name: c, n: edInCat(own, c).length, inTot: false});
  all.sort((a, b) => edCatCmp(a.name, b.name));
  const chosen = new Set(doc.cats.filter(c => edInCat(own, c).length).map(edKey));
  return `<h2 class="ed-title">🎯 ${edEsc(doc.name)}${edDirtyHtml(doc)}</h2>
    <p class="ed-help">Spunta le categorie da giocare in questo gruppo: ${chosen.size} ${chosen.size === 1 ? "scelta" : "scelte"}. Ricordati di salvare.</p>
    <div class="ed-toolbar">
      <button class="plain-button" type="button" data-ed="partall" data-v="1">Tutte</button>
      <button class="plain-button" type="button" data-ed="partall" data-v="0">Nessuna</button>
      <span class="ed-spacer"></span>${edSaveBtn(doc)}
    </div>
    <div class="ed-partlist">${all.map(x => `<label class="ed-pickrow"><input type="checkbox" data-ed="partcat" data-k="${edEsc(x.name)}" ${chosen.has(edKey(x.name)) ? "checked" : ""}>
        <span><strong>${edEsc(x.name)}</strong><small>${x.n} domande${x.inTot ? "" : " · non è più tra le categorie complete"}</small></span></label>`).join("") || `<div class="ed-empty">Nessuna categoria completa.</div>`}</div>`;
}

/* ---------- Campi dei moduli ---------- */
function edFieldHtml(f, val, path, attr) {
  const a = attr || `data-f="${edEsc(path)}"`;
  const lab = `<span class="ed-lab">${edEsc(f.label)}</span>`;
  const v = val ?? "";
  switch (f.type) {
    case "help": return `<details class="ed-field ed-wide ed-legend"><summary>${edEsc(f.label)}</summary>${f.html}</details>`;
    case "area": {
      const rows = Math.min(8, Math.max(2, String(v).split("\n").length));
      const tpl = f.templates ? `<select class="ed-tpl" data-edtpl="${edEsc(path)}" aria-label="Inserisci un modello"><option value="">📋 Modello…</option>${f.templates.map((t, i) => `<option value="${i}">${edEsc(t.label)}</option>`).join("")}</select>` : "";
      return `<div class="ed-field ${f.wide ? "ed-wide" : ""}"><div class="ed-lab-row">${lab}${tpl}</div><textarea class="g3-input" ${a} rows="${rows}" placeholder="${edEsc(f.ph || "")}">${edEsc(v)}</textarea></div>`;
    }
    case "select": return `<label class="ed-field ed-narrow">${lab}<select class="g3-input" ${a}>${f.opts.map(o => { const [ov, ol] = Array.isArray(o) ? o : [o, o]; return `<option value="${edEsc(ov)}" ${String(v) === String(ov) ? "selected" : ""}>${edEsc(ol)}</option>`; }).join("")}</select></label>`;
    case "check": return `<label class="ed-field ed-check"><input type="checkbox" ${a} ${f.one ? `data-one="${edEsc(path.split(".")[0])}"` : ""} ${v ? "checked" : ""}>${lab}</label>`;
    case "number": return `<label class="ed-field ed-narrow">${lab}<input class="g3-input" type="number" ${a} value="${edEsc(v)}"></label>`;
    case "points": return `<div class="ed-field ed-narrow">${lab}<div class="ed-stepper">
        <button class="plain-button" type="button" data-ed="pts-step" data-p="${edEsc(path)}" data-d="-1" aria-label="Meno">−</button>
        <input class="g3-input" type="text" ${a} value="${edEsc(v)}" placeholder="${edEsc(f.ph || "")}" autocomplete="off" ${f.list ? `data-list="${edEsc(f.list)}"` : ""}>
        <button class="plain-button" type="button" data-ed="pts-step" data-p="${edEsc(path)}" data-d="1" aria-label="Più">+</button></div></div>`;
    case "catpick": {
      const inDoc = edForm?.where === "doc" && ed.view === "doc";
      return `<div class="ed-field">${lab}${edCatPickHtml(a, v, {bonanza: f.k === "cat" && inDoc, extra: inDoc ? ed.doc.cats : []})}</div>`;
    }
    case "image": {
      const imgs = edImgs[f.folder] || [];
      const opts = [...new Set([...imgs, ...(v ? [v] : [])])];
      return `<div class="ed-field ed-wide ed-image">${lab}
          <div class="ed-image-row">
            <select class="g3-input" ${a}><option value="">(nessuna)</option>${opts.map(o => `<option value="${edEsc(o)}" ${o === v ? "selected" : ""}>${edEsc(o)}</option>`).join("")}</select>
            <label class="plain-button ed-upload">${f.media ? "Carica file…" : "Carica immagine…"}<input type="file" accept="image/png,image/jpeg,image/gif,image/webp${f.media ? ",audio/mpeg,audio/mp4,audio/wav,audio/ogg,video/mp4,video/webm,.m4a" : ""}" data-edupload="${edEsc(path)}" data-folder="${edEsc(f.folder)}" hidden></label>
          </div>
          ${v ? edPreview(dataRoot() + "/" + f.folder + "/" + v) : ""}
        </div>`;
    }
    default: return `<label class="ed-field ${f.wide ? "ed-wide" : f.narrow ? "ed-narrow" : ""}">${lab}<input class="g3-input" type="text" ${a} value="${edEsc(v)}" placeholder="${edEsc(f.ph || "")}" autocomplete="off" ${typeof f.list === "string" ? `data-list="${edEsc(f.list)}"` : ""}></label>`;
  }
}

const edShown = (f, d, ctx) => !f.when || f.when(d, ctx);

function edListHtml(f, rows, parent, ctx) {
  const n = rows.length;
  return `<div class="ed-list ed-wide"><div class="ed-lab">${edEsc(f.label)}</div>
      ${rows.map((r, i) => `<div class="ed-row">
          <span class="ed-rownum">${f.rowLabel ? f.rowLabel(i) : i + 1}</span>
          ${f.fields.filter(sf => edShown(sf, parent, ctx)).map(sf => edFieldHtml(sf, r[sf.k], `${f.k}.${i}.${sf.k}`)).join("")}
          ${f.fixed ? "" : `<button class="ed-x" type="button" data-ed="row-del" data-k="${f.k}" data-i="${i}" ${n <= (f.min || 0) ? "disabled" : ""} aria-label="Togli la riga">✕</button>`}
        </div>`).join("")}
      ${f.fixed || n >= (f.max || 99) ? "" : `<button class="plain-button" type="button" data-ed="row-add" data-k="${f.k}">+ ${edEsc(f.addLabel || "Aggiungi")}</button>`}
    </div>`;
}

// Le categorie già usate nel gioco (per i suggerimenti).
function edAllCats() {
  const names = [];
  const add = c => { c = edOne(c); if (c && !names.some(x => edKey(x) === edKey(c))) names.push(c); };
  if (edSpec()?.catReg) return [...edReg()];
  if (ed.view === "doc" && ed.doc?.cats) ed.doc.cats.forEach(add);
  edG?.sfuse.items.forEach(s => add(s.data.cat));
  edG?.bozze.forEach(b => (b.cats || []).forEach(add));
  return names.sort(edCatCmp);
}
const edDatalist = (id, values) => `<datalist id="${id}">${values.map(v => `<option value="${edEsc(v)}"></option>`).join("")}</datalist>`;

function edFormHtml() {
  const spec = edSpec(), d = edForm.data, ctx = edForm.where;
  const all = spec.fields.flatMap(f => [f, ...(f.fields || [])]), uses = id => all.some(f => f.list === id);
  const lists = (uses("ed-cats") ? edDatalist("ed-cats", edAllCats()) : "")
    + (uses("ed-srccats") ? edDatalist("ed-srccats", (ed.view === "doc" && ed.doc?.cats ? ed.doc.cats : []).filter(c => !edIsBonanza(c))) : "")
    + (uses("ed-points") ? edDatalist("ed-points", ED_POINTS) : "");
  const sfusa = ctx === "sfuse" && spec.kind !== "secche";
  return `<div class="ed-overlay"><div class="ed-dialog ed-form" role="dialog" aria-label="Modulo">
      <h3>${edEsc(edForm.idx === null ? edNew(ed.m) : "Modifica " + edUnit(ed.m))}${sfusa ? (edFem(ed.m) ? " (sfusa)" : " (sfuso)") : ""}</h3>
      <div class="ed-form-body">${spec.fields.filter(f => edShown(f, d, ctx)).map(f => f.type === "list" ? edListHtml(f, d[f.k] || [], d, ctx) : edFieldHtml(f, d[f.k], f.k)).join("")}</div>
      ${SERVED ? aggFlagHtml(ed.m, edForm.aggOld || d, edForm.aggOn, edForm.aggWd, edForm.aggTest, edForm.aggO) : ""}
      ${lists}
      ${edErr ? `<div class="ed-note is-error" role="alert">${edEsc(edErr)}</div>` : ""}
      <div class="ed-dialog-actions">${edForm.idx !== null && ed.m === 1 ? `<button class="plain-button" type="button" data-ed="prova-form">▶ Prova</button><span class="ed-spacer"></span>` : ""}<button class="plain-button" type="button" data-ed="form-cancel">Annulla</button><button class="plain-button confirm" type="button" data-ed="form-save">Salva</button></div>
    </div></div>`;
}

// Legge nel modulo aperto i valori scritti.
function edCollect() {
  if (!edForm || !activeView) return;
  const spec = edSpec(), d = edForm.data;
  const el = p => activeView.querySelector(`.ed-form [data-f="${CSS.escape(p)}"]`);
  const read = (f, p, cur) => { const e = el(p); return !e ? cur : f.type === "check" ? e.checked : f.type === "catpick" ? edCatRead(e) : e.value; };
  for (const f of spec.fields) {
    if (f.type === "help") continue;
    if (f.type === "list") d[f.k] = (d[f.k] || []).map((r, i) => Object.fromEntries(f.fields.map(sf => [sf.k, read(sf, `${f.k}.${i}.${sf.k}`, r[sf.k])])));
    else d[f.k] = read(f, f.k, d[f.k]);
  }
}

// Jeopardy: nel file il file scelto diventa " {media: nome}" in fondo alla domanda o alla risposta.
const edMediaTok = n => edOne(n) ? ` {media: ${edOne(n).replace(/[{}|]/g, "")}}` : "";
const ED_MEDIA_RE = /\.(png|jpe?g|gif|webp|mp3|m4a|wav|ogg|mp4|webm)$/i;
const edPreview = src => /\.(mp3|m4a|wav|ogg)$/i.test(src) ? `<audio class="ed-preview" src="${edEsc(src)}" controls></audio>`
  : /\.(mp4|webm)$/i.test(src) ? `<video class="ed-preview" src="${edEsc(src)}" controls></video>` : `<img class="ed-preview" src="${edEsc(src)}" alt="">`;
async function edLoadImages(spec) {
  for (const f of spec.fields) if (f.type === "image") edImgs[f.folder] = await edList(dataRoot() + "/" + f.folder, f.media ? ED_MEDIA_RE : /\.(png|jpe?g|gif|webp)$/i);
}

/* ---------- Finestre ---------- */
function edModalHtml() {
  const md = edModal, spec = edSpec();
  let body = "", ok = "OK", wide = false;
  if (md.kind === "name" && spec.catReg && (md.purpose === "cat-new" || md.purpose === "cat-rename")) {
    body = `<div class="ed-field ed-wide"><span class="ed-lab">${md.purpose === "cat-new" ? "Scegli una categoria dell'elenco o creane una nuova (entra anche nell'elenco)" : "Al posto di «" + edEsc(md.value) + "»"}</span>
      ${edCatPickHtml('id="ed-cat"', md.purpose === "cat-rename" ? md.value : md.cat || "", {bonanza: true})}</div>`;
    ok = md.ok || "OK";
  } else if (md.kind === "name" && md.pick) {
    body = `<label class="ed-field ed-wide"><span class="ed-lab">Quale categoria</span><select class="g3-input" id="ed-regpick">${edReg().map((c, i) => `<option value="${i}">${edEsc(c)}</option>`).join("")}</select></label>
      <label class="ed-field ed-wide"><span class="ed-lab">${edEsc(md.label)}</span><input class="g3-input" type="text" id="ed-name" value="" autocomplete="off" data-focus></label>`;
    ok = md.ok;
  } else if (md.kind === "name") {
    body = `<label class="ed-field ed-wide"><span class="ed-lab">${edEsc(md.label)}</span><input class="g3-input" type="text" id="ed-name" value="${edEsc(md.value || "")}" autocomplete="off" data-focus></label>`;
    ok = md.ok || "Crea";
  } else if (md.kind === "tobozza") {
    const target = md.target ?? (edG.bozze.length ? "0" : "new");
    body = edCatGame(ed.m) ? `<p>${md.ids.length} ${md.ids.length === 1 ? "domanda" : "domande"} da copiare nella bozza.</p>`
      : `<p>${md.ids.length} ${md.ids.length === 1 ? edUnit(ed.m) : "elementi"} da copiare. In quale bozza?</p>
      <div class="ed-choices">${edG.bozze.map((b, i) => `<label class="ed-check"><input type="radio" name="ed-bozza" value="${i}" ${target === String(i) ? "checked" : ""}> ${edEsc(b.name)}</label>`).join("")}
        <label class="ed-check"><input type="radio" name="ed-bozza" value="new" ${target === "new" ? "checked" : ""}> Nuova bozza: <input class="g3-input ed-inline" type="text" id="ed-name" value="${edEsc(md.value || "")}" placeholder="nome della bozza"></label></div>`;
    if (spec.catReg) body += `<div class="ed-field ed-wide"><span class="ed-lab">In quale categoria della bozza?</span>${edCatPickHtml('id="ed-cat"', md.cat, {empty: "Ognuna nella sua categoria", bonanza: true})}</div>`;
    else if (spec.pool) body += `<label class="ed-field ed-wide"><span class="ed-lab">In quale categoria della bozza?</span><input class="g3-input" type="text" id="ed-cat" data-list="ed-allcats" value="${edEsc(md.cat || "")}" placeholder="vuoto = ognuna nella sua categoria" autocomplete="off"></label>
        ${edDatalist("ed-allcats", edAllCats())}`;
    ok = "Copia";
  } else if (md.kind === "confirm") {
    if (edCatGame(ed.m)) {
      const datas = ed.doc.items.map(it => it.data), list = ed.doc.cats.map(c => [c, edInCat(datas, c).length]);
      const ready = list.filter(([, n]) => edNeedOk(spec, n)), rest = list.filter(([, n]) => !edNeedOk(spec, n));
      body = ready.length ? `<p>Vanno in <strong>Quiz completi</strong>: ${ready.map(([c]) => edEsc(c)).join(", ")}.</p>
          ${rest.length ? `<p class="ed-help">Restano nella bozza (non hanno ${edNeedTxt(spec)}): ${rest.map(([c, n]) => `${edEsc(c)} (${n})`).join(", ")}.</p>` : ""}`
        : `<p>Nessuna categoria ha ${edNeedTxt(spec)}: non c'è niente da confermare.</p>`;
    } else {
      body = `<label class="ed-field ed-wide"><span class="ed-lab">Nome del file del quiz</span><input class="g3-input" type="text" id="ed-name" value="${edEsc(ed.doc.orig ? fileShow(ed.doc.orig.split("/").pop().replace(/\.(txt|html?)$/i, "")) : ed.doc.header?.title || ed.doc.name)}" autocomplete="off"></label>
         <label class="ed-field ed-wide"><span class="ed-lab">Cartella</span><select class="g3-input" id="ed-group">${edG.groups.map(g => `<option value="${edEsc(g.dir)}" ${ed.doc.orig && ed.doc.orig.startsWith(edBase(ed.m) + "/" + g.dir + "/") ? "selected" : ""}>${edEsc(g.name)}</option>`).join("")}<option value="" ${ed.doc.orig && !ed.doc.orig.slice(edBase(ed.m).length + 1).includes("/") ? "selected" : ""}>Altri (nessuna categoria)</option></select></label>`;
    }
    if (ed.m !== 7) body += `<p class="ed-help">Dopo la conferma la bozza viene eliminata.</p>`;
    ok = "✔ Conferma";
  } else if (md.kind === "pick") {
    wide = true;
    const o = {sel: md.chosen, selKind: "pk", fold: "p:", empty: "Non c'è niente da aggiungere.", usedPrefix: false ? "Nei quiz:" : "Usata in:",
      freeLabel: false ? "In nessun quiz" : "Non usate", usedLabel: false ? "Già in un quiz" : "Già usate", usedShort: "già usate",
      noCat: false ? "Domande secche (senza categoria)" : undefined};
    body = `<p>Scegli cosa aggiungere ${md.src === "sfuse" ? (false ? "da tutte le domande" : "dalle sfuse") : "da tutte le domande"}:</p>
      <div class="ed-picklist">${spec.pool || false ? edPoolHtml(md.list, o) : edFlatHtml(md.list, o)}</div>
      ${spec.catReg ? `<div class="ed-field ed-wide"><span class="ed-lab">In quale categoria?</span>${edCatPickHtml('id="ed-cat"', md.cat, {empty: "Ognuna nella sua categoria", bonanza: true, extra: ed.doc.cats})}</div>`
        : spec.pool ? `<label class="ed-field ed-wide"><span class="ed-lab">In quale categoria?</span><input class="g3-input" type="text" id="ed-cat" data-list="ed-doccats" value="${edEsc(md.cat || "")}" placeholder="vuoto = ognuna nella sua categoria" autocomplete="off"></label>
        ${edDatalist("ed-doccats", ed.doc.cats || [])}` : ""}`;
    ok = `Aggiungi (${md.chosen.size})`;
  } else if (md.kind === "cats") {
    body = `<p>Quali categorie aggiungere al quiz? Le domande che ci sono già non vengono doppiate.</p>
      <div class="ed-choices">${md.groups.map(g => `<label class="ed-check"><input type="checkbox" data-catpick="${edEsc(g.key)}"> ${edEsc(g.name)} <small>(${g.items.length})</small></label>`).join("") || "<p>Nessuna categoria.</p>"}</div>`;
    ok = "Aggiungi";
  }
  return `<div class="ed-overlay"><div class="ed-dialog ${wide ? "ed-dialog--wide" : ""}" role="dialog" aria-label="${edEsc(md.title || "")}">
      <h3>${edEsc(md.title || "")}</h3>${body}${edErr ? `<div class="ed-note is-error" role="alert">${edEsc(edErr)}</div>` : ""}
      <div class="ed-dialog-actions"><button class="plain-button" type="button" data-ed="modal-cancel">Annulla</button><button class="plain-button confirm" type="button" data-ed="modal-ok">${ok}</button></div>
    </div></div>`;
}

/* ---------- Bozze ---------- */
const edBozzaLabel = name => `Bozza «${name}»`;

async function edReadBozza(path) {
  const b = JSON.parse(await fetchText(path));
  const doc = {type: "bozza", path, name: b.name, header: b.header || {}, ...(typeof b.orig === "string" ? {orig: b.orig} : {}), items: (b.items || []).map(it => ({id: edSafeId(it.id), from: it.from || null, fromTotale: !!it.fromTotale, data: it.data || {}}))};
  if (edSpec().pool) doc.cats = edCatsOf(b.cats, doc.items.map(it => it.data));
  return doc;
}
const edSaveBozza = doc => edWrite(doc.path, JSON.stringify({name: doc.name, header: doc.header, ...(doc.orig ? {orig: doc.orig} : {}), ...(doc.cats ? {cats: doc.cats} : {}), items: doc.items}, null, 1));

// Rinomina una bozza: nuovo file, e le sfuse che la citano puntano al nuovo nome.
async function edRenameBozza(path, newName) {
  const file = edFileName(newName), name = fileShow(file);
  if (!name) throw new Error("Scrivi il nuovo nome.");
  const b = edG.bozze.find(x => x.path === path);
  if (!b) return;
  if (edG.bozze.some(x => x !== b && x.name.toLowerCase() === name.toLowerCase())) throw new Error("C'è già una bozza che si chiama «" + name + "».");
  const doc = ed.view === "doc" && ed.doc.path === path ? ed.doc : await edReadBozza(path);
  const oldLabel = edBozzaLabel(b.name), newLabel = edBozzaLabel(name), newPath = edBozzeDir(ed.m) + "/" + file + ".json";
  if (doc.header && (!doc.header.title || doc.header.title === b.name)) doc.header.title = name;
  doc.name = name;
  doc.path = newPath;
  await edSaveBozza(doc);
  // Su Windows "Bozza" e "bozza" sono lo stesso file: non va eliminato.
  if (newPath.toLowerCase() !== path.toLowerCase()) await edDelete(path);
  for (const s of edG.sfuse.items) s.used = s.used.map(u => u === oldLabel ? newLabel : u);
  await edSaveSfuse();
  edMsg = `La bozza «${b.name}» ora si chiama «${name}».`;
  b.name = name;
  b.path = newPath;
}

async function edNewBozza(name) {
  const file = edFileName(name);
  name = fileShow(file);
  if (!name) throw new Error("Scrivi un nome per la bozza.");
  if (edG.bozze.some(b => b.name.toLowerCase() === name.toLowerCase())) throw new Error("C'è già una bozza che si chiama «" + name + "».");
  const spec = edSpec();
  const doc = {type: "bozza", path: edBozzeDir(ed.m) + "/" + file + ".json", name, header: spec.header ? {title: name} : {}, items: []};
  if (spec.pool) doc.cats = [];
  await edSaveBozza(doc);
  edG.bozze.push({name, path: doc.path, count: 0, cats: []});
  return doc;
}

function edAddUsed(sfusa, label) { if (sfusa && !sfusa.used.includes(label)) sfusa.used.push(label); }
function edRemoveUsed(id, label) { const s = edG.sfuse.items.find(x => x.id === id); if (s) s.used = s.used.filter(u => u !== label); }

// Una domanda sfusa che entra in una categoria scelta (nel Jeopardy il Bonanza ricorda da dove viene).
function edIntoCat(data, cat) {
  const spec = edSpec(), d = edClone(data);
  if (!spec.pool) return d;
  cat = edOne(cat);
  if (cat) {
    if (spec.bonanza && edIsBonanza(cat) && !edIsBonanza(d.cat)) d.src = edOne(d.cat);
    d.cat = cat;
  }
  if (!edOne(d.cat)) d.cat = "Senza categoria";
  return d;
}

async function edCopyToBozza(ids, target, newName, cat) {
  const doc = target === "new" ? await edNewBozza(newName) : await edReadBozza(edG.bozze[Number(target)].path);
  for (const id of ids) {
    const s = edG.sfuse.items.find(x => x.id === id);
    if (!s) continue;
    doc.items.push({id: edId(), from: s.id, data: edIntoCat(s.data, cat)});
    edAddUsed(s, edBozzaLabel(doc.name));
  }
  edEnsureCats(doc);
  await edSaveBozza(doc);
  await edSaveSfuse();
  const b = edG.bozze.find(x => x.path === doc.path);
  if (b) { b.count = doc.items.length; b.cats = doc.cats || []; }
  edSel.clear();
  edMsg = `Copiate ${ids.length} in «${doc.name}».`;
}

// Giochi con un file solo: le sfuse scelte vanno in «Tutte le domande» (quelle che ci sono già non vengono doppiate).
async function edToTutte(ids) {
  const spec = edSpec(), path = edTotalePath(ed.m);
  const tot = await edReadDoc(ed.m, path);
  const have = new Set(tot.items.map(it => edKey(spec.sum(it.data))));
  const add = [];
  for (const id of ids) {
    const s = edG.sfuse.items.find(x => x.id === id);
    if (!s || have.has(edKey(spec.sum(s.data)))) continue;
    add.push(edClone(s.data));
    have.add(edKey(spec.sum(s.data)));
  }
  if (add.length) {
    const text = edDocText(spec, tot.comments, tot.header, [...tot.items.map(it => it.data), ...add]);
    edWarn = edCheck(spec, text, spec.file);
    await edWrite(path, text);
    edG.total = tot.items.length + add.length;
  }
  // Spostate: non restano nelle sfuse (anche quelle che in Tutte c'erano già).
  edG.sfuse.items = edG.sfuse.items.filter(x => !ids.includes(x.id));
  await edSaveSfuse();
  edSel.clear();
  edMsg = add.length ? `Spostate ${add.length} in «Tutte le domande».${add.length < ids.length ? ` (${ids.length - add.length} c'erano già.)` : ""}` : "C'erano già tutte in «Tutte le domande».";
}

async function edConfirmBozza(name, group) {
  const spec = edSpec(), doc = ed.doc, base = edBase(ed.m);
  const datas = doc.items.map(it => it.data);
  if (!datas.length) throw new Error("La bozza è vuota.");
  let label, warnings = [];
  if (spec.pool) edEnsureCats(doc);
  if (edCatGame(ed.m)) return edConfirmCategorie(doc, datas);
  if (spec.pool) {
    const bad = doc.cats.map(c => [c, edInCat(datas, c).length]).filter(([, n]) => n && n !== spec.need);
    if (bad.length) throw new Error(`Per confermare, ogni categoria deve avere esattamente ${spec.need} domande: ${bad.map(([c, n]) => `«${c}» ne ha ${n}`).join(", ")}.`);
  }
  {
    const file = edFileName(name);
    name = fileShow(file);
    if (!name) throw new Error("Scrivi il nome del file del quiz.");
    const path = base + "/" + (group ? group + "/" : "") + file + ".txt";
    if (edG.completi.some(c => c.path === path) && !await fruConfirm("Esiste già un quiz «" + name + "». Sostituirlo?")) return false;
    const header = {...doc.header, title: doc.header.title || name};
    const text = edDocText(spec, "", header, datas, doc.cats);
    warnings = edCheck(spec, text, file + ".txt");
    await edWrite(path, text);
    label = `Quiz «${name}»`;
  }
  // Le sfuse usate in questa bozza ora puntano al quiz completo.
  const old = edBozzaLabel(doc.name);
  for (const s of edG.sfuse.items) if (s.used.includes(old)) { s.used = s.used.filter(u => u !== old); edAddUsed(s, label); }
  await edSaveSfuse();
  await edDelete(doc.path);
  edWarn = warnings;
  edMsg = `Bozza confermata: ora è in ${label}.`;
  return true;
}

// Categorie: le categorie con esattamente 20 domande vanno in categorie.txt; le altre restano nella bozza.
// only = nome di una categoria: si conferma solo quella.
async function edConfirmCategorie(doc, datas, only) {
  const spec = edSpec(), ready = doc.cats.filter(c => (!only || edKey(c) === edKey(only)) && edNeedOk(spec, edInCat(datas, c).length));
  if (!ready.length) throw new Error(only ? `«${only}» deve avere ${edNeedTxt(spec)}.` : `Nessuna categoria ha ${edNeedTxt(spec)}.`);
  const isReady = d => ready.some(c => edKey(c) === edKey(d.cat));
  const tot = await edReadDoc(ed.m, edTotalePath(ed.m));
  const same = ready.filter(c => tot.cats.some(x => edKey(x) === edKey(c)));
  if (same.length && !await fruConfirm(`Tra le categorie complete c'è già ${same.map(c => "«" + c + "»").join(", ")}. Sostituire?`)) return false;
  const keep = tot.items.map(it => it.data).filter(d => !same.some(c => edKey(c) === edKey(d.cat)));
  const add = datas.filter(isReady), all = [...keep, ...add];
  const text = edDocText(spec, tot.comments, {}, all, edCatsOf(tot.cats, all));
  const warnings = edCheck(spec, text, spec.file);
  await edWrite(edTotalePath(ed.m), text);
  const moved = doc.items.filter(it => isReady(it.data)), old = edBozzaLabel(doc.name);
  doc.items = doc.items.filter(it => !moved.includes(it));
  doc.cats = doc.cats.filter(c => !ready.includes(c));
  for (const it of moved) {
    const s = it.from && edG.sfuse.items.find(x => x.id === it.from);
    if (!s) continue;
    if (!doc.items.some(x => x.from === s.id)) s.used = s.used.filter(u => u !== old);
    edAddUsed(s, "Categorie complete");
  }
  await edSaveSfuse();
  await edSaveBozza(doc);
  const b = edG.bozze.find(x => x.path === doc.path);
  if (b) { b.count = doc.items.length; b.cats = [...doc.cats]; }
  edWarn = warnings;
  edMsg = `Confermate: ${ready.join(", ")}. Ora sono in «Categorie complete».`;
  return true;
}

/* ---------- File completi ---------- */
function edDocText(spec, comments, header, datas, cats) {
  return (comments ? comments + "\n\n" : "") + spec.write(header || {}, datas, cats) + "\n";
}
// Controlla il testo con le stesse regole del gioco: un errore blocca, gli avvisi no.
function edCheck(spec, text, name) {
  try { return spec.check(text, name) || []; }
  catch (e) { throw new Error("Non salvato, il quiz non è ancora giocabile: " + (e?.message || e)); }
}

async function edSaveDoc() {
  const spec = edSpec(), doc = ed.doc, m = ed.m, datas = doc.items.map(it => it.data);
  const text = edDocText(spec, doc.comments, doc.header, datas, doc.cats);
  let warnings;
  try { warnings = edCheck(spec, text, doc.path.split("/").pop().replace(/\.html?$/i, ".txt")); }
  catch (e) {
    // Quiz completo non più giocabile (es. tolta una lettera): si può rimettere tra le bozze.
    if (doc.type !== "file" || doc.totale || edCatGame(m) || !edTabList(m).some(t => t[0] === "bozze")) throw e;
    const uses = await edSessionsUsing(doc.path);
    const warn = uses.length ? `\n\nAttenzione: è nelle sessioni ${uses.map(n => "«" + n + "»").join(", ")}. Finché non confermi di nuovo la bozza (con lo stesso nome e la stessa categoria, già proposti), lì questo gioco non parte.` : "";
    if (!await fruConfirm(e.message + "\n\nVuoi rimetterlo tra le bozze? Il quiz esce dai completi e lo ritrovi in «Bozze», da finire e poi confermare di nuovo." + warn)) throw e;
    return edDocToBozza(doc, datas);
  }
  // Gruppi: le domande che non sono in «Tutte le domande» vengono aggiunte anche lì.
  let totText = null, extra = "";
  if (spec.kind === "single" && !spec.pool && !doc.totale) {
    const tot = await edReadDoc(m, edTotalePath(m));
    const have = new Set(tot.items.map(it => edKey(spec.sum(it.data))));
    const add = datas.filter(d => !have.has(edKey(spec.sum(d))));
    if (add.length) {
      totText = edDocText(spec, tot.comments, tot.header, [...tot.items.map(it => it.data), ...add]);
      warnings = warnings.concat(edCheck(spec, totText, spec.file));
      extra = ` ${add.length === 1 ? "Una domanda nuova è stata aggiunta" : add.length + " domande nuove sono state aggiunte"} anche a «Tutte le domande».`;
      edG.total = tot.items.length + add.length;
    }
  }
  let path = doc.path;
  if (/\.html?$/i.test(path)) path = path.replace(/\.html?$/i, ".txt");
  await edWrite(path, text);
  if (totText) await edWrite(edTotalePath(m), totText);
  if (path !== doc.path) { await edDelete(doc.path); doc.path = path; doc.converted = false; }
  doc.dirty = false;
  await aggApplyPending(doc);
  if (spec.kind !== "groups" && !doc.totale && !edG.files.some(f => f.path === path)) edG.files.push({label: doc.name, path});
  if (doc.totale) edG.total = spec.pool ? edCatsOf(doc.cats, datas).length : datas.length;
  if (spec.kind === "secche") await edUsedSecche();
  edWarn = warnings;
  edMsg = "Salvato." + extra;
}

// Le modifiche alle risposte dinamiche fatte in un quiz completo, applicate quando il quiz si salva.
async function aggApplyPending(doc) {
  const list = doc.aggPending || [];
  delete doc.aggPending;
  for (const args of list) try { await aggSet(...args); } catch (e) { edWarn = (edWarn || []).concat("⏳ Non sono riuscito a salvare il segno «risposta dinamica»: " + (e?.message || e)); }
}
// Le sessioni che giocano questo file (nomi).
async function edSessionsUsing(path) {
  if (typeof sesLoadList !== "function") return [];
  try { await sesLoadList(); } catch { return []; }
  const rel = path.slice(dataRoot().length + 1);
  return ses.list.filter(x => (x.games || []).some(g => g.src === rel)).map(x => x.name);
}
// Un quiz completo torna bozza: nuova bozza con lo stesso nome (o "nome 2"…), il file completo si cancella.
async function edDocToBozza(doc, datas) {
  const spec = edSpec(), m = ed.m;
  let name = doc.name, n = 2;
  while (edG.bozze.some(b => b.name.toLowerCase() === name.toLowerCase())) name = doc.name + " " + n++;
  const path = edBozzeDir(m) + "/" + edFileName(name) + ".json";
  const b = {type: "bozza", path, name, header: {...doc.header}, orig: doc.path, items: datas.map(d => ({id: edId(), from: null, data: edClone(d)}))};
  if (spec.pool) b.cats = edCatsOf(doc.cats, datas);
  await edSaveBozza(b);
  await edDelete(doc.path);
  await aggApplyPending(doc);
  // Le sfuse che puntavano al quiz ora puntano alla bozza.
  const old = `Quiz «${doc.name}»`;
  for (const s of edG.sfuse.items) if (s.used.includes(old)) { s.used = s.used.filter(u => u !== old); edAddUsed(s, edBozzaLabel(name)); }
  await edSaveSfuse();
  doc.dirty = false;
  await edGo({view: "game", m, tab: "bozze", reload: true});
  await edOpenDoc(await edReadBozza(path), "bozze");
  edMsg = `«${doc.name}» non era più completo: ora è tra le bozze come «${name}». Quando è pronto, «✔ Conferma bozza».`;
}

/* ---------- Risposte dinamiche: risposte che cambiano nel tempo ("⏳") ----------
   <dati>/_editor/aggiornabili.json = {items: [{id, m, q, a, controllata, wd}]}: le domande segnate nel modulo.
   q = testo della domanda, a = risposta al momento del controllo, controllata = "AAAA-MM-GG" ("" = mai),
   wd = ricerca Wikidata (SPARQL che restituisce ?ans) per le domande che si controllano da sole,
   proposta = risposta nuova trovata da Wikidata, in attesa che tu la confermi.
   Dopo AGG_MONTHS mesi una domanda torna "da ricontrollare". Le risposte cambiano solo quando confermi. */
const AGG_PATH = () => dataRoot() + "/_editor/aggiornabili.json";
// Giochi con una risposta sola: [campo domanda, campo risposta]. Negli altri la risposta si cambia aprendo la domanda.
const AGG_ANS = {3: ["question", "answer"], 4: ["q", "a"], 7: ["q", "a"], 11: ["q", "answers"], 13: ["def", "ans"], 15: ["q", "a"], 16: ["q", "ok"]};
// Top 5 (gioco 11): la "risposta" è la classifica intera, scritta "Nome = valore | Nome = valore | …" (1° … 5°).
const aggTopStr = list => list.map(a => edOne(a?.name) + (edOne(a?.value) ? " = " + edOne(a.value) : "")).join(" | ");
const aggTopList = str => String(str || "").split(" | ").map(t => { const i = t.lastIndexOf(" = "); return i < 0 ? {name: t.trim(), value: ""} : {name: t.slice(0, i).trim(), value: t.slice(i + 3).trim()}; });
// Posizioni che si aggiornano (o.posti "1,3"; vuoto = tutte e 5).
const aggShowA = (m, a) => m === 11 ? aggTopList(a).map((r, i) => (i < 5 ? i + 1 + "° " : "pari merito: ") + r.name + (r.value ? " (" + r.value + ")" : "")).join(" · ") : a;
// Top 5, pari merito oltre il 5°: nel modulo una riga per nome, «Nome = valore».
const aggTieList = str => String(str || "").split("\n").map(t => t.trim()).filter(Boolean).map(t => { const i = t.lastIndexOf(" = "); return i < 0 ? {name: t, value: ""} : {name: t.slice(0, i).trim(), value: t.slice(i + 3).trim()}; });
const aggTieStr = list => list.map(t => t.name + (t.value ? " = " + t.value : "")).join("\n");
// La classifica trovata (5 + pari merito) dentro i dati della domanda (solo le posizioni scelte).
function aggTopPut(d, str, o) {
  const nl = aggTopList(str), posti = aggPosti(o);
  d.answers = (d.answers || []).map((a, i) => !posti.includes(i + 1) || !nl[i] ? a : {...a, name: nl[i].name, value: nl[i].value, alt: aggSameOne(a.name, nl[i].name) ? a.alt : ""});
  if (posti.includes(5)) d.tie = aggTieStr(nl.slice(5));
}
const aggPosti = o => o?.posti ? o.posti.split(",").map(Number) : [1, 2, 3, 4, 5];
const aggSameFor = (m, a, b) => m !== 11 ? aggSame(a, b) : (() => { const x = aggTopList(a), y = aggTopList(b);
  return x.length === y.length && x.every((r, i) => (r.name || y[i].name ? aggSameOne(r.name, y[i].name) : true) && aggNum(r.value) === aggNum(y[i].value)); })();
const AGG_MONTHS = 6;
let agg = null;   // {items, wd: {id: {value, same} | {error}}}
const aggToday = () => new Date().toLocaleDateString("sv");
// "AAAA-MM-GGTHH:MM" (ora locale): data e ora del controllo.
const aggNow = () => { const d = new Date(); return d.toLocaleDateString("sv") + "T" + d.toTimeString().slice(0, 5); };
const aggWhen = s => s ? new Date(s).toLocaleDateString("it-IT") + (s.includes("T") ? " alle " + s.slice(11, 16) : "") : "";
const aggQ = (m, d) => edOne(AGG_ANS[m] ? d[AGG_ANS[m][0]] : ED_SPECS[m].sum(d));
const aggA = (m, d) => m === 11 ? aggTopStr([...(d.answers || []), ...aggTieList(d.tie)]) : AGG_ANS[m] ? edOne(d[AGG_ANS[m][1]]) : "";
const aggFind = (m, d) => agg?.items.find(x => x.m === m && edKey(x.q) === edKey(aggQ(m, d)));
// Stessa risposta anche con le parole in un altro ordine o con "del", "di"… in più (Sud Sudan = Sudan del Sud).
const aggWords = v => edKey(v).split(" ").filter(w => w && !/^(il|lo|la|i|gli|le|l|di|del|della|dei|degli|delle|de|d|e|ed|the|of)$/.test(w)).sort().join(" ");
// Un nome: uguale se tutte le parole del più corto stanno nel più lungo ("Raul" = "Raúl González Blanco").
const aggSameOne = (a, b) => {
  if (edKey(a) && edKey(a) === edKey(b)) return true;
  const [x, y] = [aggWords(a), aggWords(b)].map(v => v.split(" ").filter(Boolean));
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every(w => long.includes(w));
};
// Più nomi separati da virgole: stesso numero di nomi e ognuno trova il suo, in qualsiasi ordine
// (un nome in più o in meno = risposta cambiata).
const aggSame = (a, b) => {
  const [x, y] = [a, b].map(v => String(v || "").split(",").map(t => t.trim()).filter(Boolean));
  if (x.length < 2 && y.length < 2) return aggSameOne(a, b);
  if (x.length !== y.length) return false;
  const left = [...y];
  return x.every(n => { const i = left.findIndex(m => aggSameOne(n, m)); return i >= 0 && left.splice(i, 1).length; });
};
// La ricerca Wikidata: un link di query.wikidata.org (la ricerca è scritta dopo "#") oppure il testo SPARQL.
const aggSparql = wd => { const t = String(wd || "").trim(), i = t.indexOf("#"); return /^https?:\/\/query\.wikidata\.org\//i.test(t) && i > 0 ? decodeURIComponent(t.slice(i + 1)) : t; };
// Risposta = colonna ?ans della prima riga; se manca, la prima colonna che non è un codice Wikidata (preferendo le "...Label").
// Opzioni del link (x.o): righe "" = la prima | "pari" = la prima e quelle con lo stesso numero | "tutte" | "ultima";
// bandiera = il nome è il paese della bandiera nella cella del nome; "{anno}" nel link = l'anno di oggi;
// grassetto = solo nomi in grassetto; valore = risposta "Nome (numero)"; colonna = titolo della colonna del numero
// (vuota = la prima colonna con numeri dopo il nome); cerca = solo righe che contengono quel testo.
const aggOpt = o => {
  const r = {};
  if (["pari", "tutte", "ultima"].includes(o?.righe)) r.righe = o.righe;
  if (["giu", "su"].includes(o?.ordina)) r.ordina = o.ordina;
  if (AGG_UNITA[o?.unita]) r.unita = o.unita;
  if (o?.bandiera) r.bandiera = true;
  if (o?.grassetto) r.grassetto = true;
  if (o?.valore) r.valore = true;
  for (const k of ["nome", "colonna", "cerca", "escludi"]) if (edOne(o?.[k])) r[k] = edOne(o[k]).slice(0, 80);
  if (edOne(o?.modello).includes("{")) r.modello = edOne(o.modello).slice(0, 200);
  if (edOne(o?.modnum).includes("{")) r.modnum = edOne(o.modnum).slice(0, 200);
  const posti = [...new Set(String(o?.posti || "").match(/[1-5]/g) || [])].sort().join(",");
  if (posti && posti !== "1,2,3,4,5") r.posti = posti;
  return r;
};
const aggOptSame = (a, b) => JSON.stringify(aggOpt(a)) === JSON.stringify(aggOpt(b));
// Il primo numero: "1.487" / "1 487" = 1487, "3,5" resta 3,5, ma "1968, 1984" = 1968 (due numeri, non uno).
const aggNum = t => (String(t).replace(/(\d)[\s.\u00a0](?=\d{3}(?!\d))/g, "$1").match(/\d+(?:,\d+)?/) || [""])[0];
// Il numero all'italiana: "21700" → "21.700", "1,234.5" (dot = pagina col punto per i decimali, es. inglese) → "1.234,5",
// "9.11" inglese → "9,11". Gli anni (4 cifre senza separatore) restano come sono: 2026, non 2.026.
const aggFmt = (t, dot) => {
  const tok = (String(t ?? "").replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").match(/\d+(?:[.,]\d+)*/) || [""])[0];
  if (!tok) return "";
  const dec = dot ? "." : ",", th = dot ? "," : ".";
  let [int, frac = ""] = tok.split(dec);
  // Un separatore delle migliaia non seguito da 3 cifre è in realtà quello dei decimali ("1.5").
  const k = int.lastIndexOf(th);
  if (!frac && k >= 0 && !/^\d{3}$/.test(int.slice(k + 1))) [int, frac] = [int.slice(0, k), int.slice(k + 1)];
  int = int.split(th).join("");
  const sp = /\d[\s\u00a0\u202f]\d{3}(?!\d)/.test(String(t ?? ""));   // "1 487": c'era un separatore delle migliaia
  frac = frac.replace(/0+$/, "");   // "3.070 billion" → 3,07
  return (sp || tok.includes(th) || int.length > 4 ? int.replace(/\B(?=(\d{3})+$)/g, ".") : int) + (frac ? "," + frac : "");
};
// Il valore vero per ordinare: "3.07 billion" = 3,07 miliardi, "800 million" = 800 milioni (il numero all'italiana × la parola).
const AGG_UNITA = {mila: 1e3, milioni: 1e6, miliardi: 1e9, intero: 1};
const aggAmount = (t, dot) => {
  const v = parseFloat(aggFmt(t, dot).replace(/\./g, "").replace(",", "."));
  if (isNaN(v)) return null;
  const w = String(t).toLowerCase();
  return v * (/\b(billion|bn|miliard[oi]|mld)\b/.test(w) ? 1e9 : /\b(million|mln|milion[ei])\b/.test(w) ? 1e6 : /\b(thousand|mila)\b/.test(w) ? 1e3 : 1);
};
// Wikipedia in queste lingue scrive i decimali col punto (9.11), le altre con la virgola.
const aggDot = lang => /^(en|simple|ja|zh|ko|he|hi|th)$/.test(lang);
const aggClean = t => String(t || "").replace(/\u00a0/g, " ").replace(/[†‡✝]/g, "").replace(/\s+/g, " ").trim();
const AGG_HIDE = '[style*="display:none"], [style*="display: none"], sup, .sortkey, .mw-editsection';
// Dalle righe trovate alla risposta, secondo le opzioni.
// Modello: "{Calciatore} ({Da} → {A}, {Anno})": tra graffe il titolo di una colonna (basta una parte), {nome} e {numero}.
function aggFill(tpl, r) {
  const cols = r.cols || {};
  const col = k => { const key = edKey(k); if (key === "nome") return r.name; if (key === "numero") return r.value;
    // Se il titolo non c'è, basta la prima parola: {Autore/1} trova "Autore/i".
    const h = Object.keys(cols).find(c => c === key) ?? Object.keys(cols).find(c => c.includes(key)) ?? Object.keys(cols).find(c => c.split(" ")[0] === key.split(" ")[0]); return h === undefined ? "" : cols[h]; };
  // "Neymar (1)": il numero tra parentesi in fondo alla cella è una nota della pagina, non fa parte del nome.
  return aggClean(tpl.replace(/\{([^{}]+)\}/g, (_, k) => String(col(k) || "").replace(/\s*\(\d+\)$/, "")));
}
// raw = le righe scelte {name, value} (per la Top 5), altrimenti il testo della risposta.
function aggPick(rows, o, raw) {
  const want = o.cerca ? edKey(o.cerca) : "";
  if (want) rows = rows.filter(r => r.text.includes(want));
  if (o.grassetto) rows = rows.filter(r => r.bold);
  // Escludi: anche i segni che il testo pulito non ha più ("†" = account di un marchio).
  if (o.escludi) rows = rows.filter(r => !String(r.all ?? r.text).toLowerCase().includes(o.escludi.toLowerCase()));
  if (!rows.length) return raw ? [] : "";
  // Ordina per numero (la pagina non è sempre in ordine): senza numero vanno in fondo.
  if (o.ordina) {
    const k = r => r.n ?? aggAmount(r.value, false) ?? (o.ordina === "giu" ? -Infinity : Infinity);
    rows = [...rows].sort((a, b) => o.ordina === "giu" ? k(b) - k(a) : k(a) - k(b));
  }
  const pick = o.righe === "tutte" ? rows : o.righe === "pari" ? rows.filter(r => r.value === rows[0].value) : o.righe === "ultima" ? rows.slice(-1) : rows.slice(0, 1);
  // Modello del numero: "{numero} milioni" → "686 milioni" (vale anche per {numero} nel modello della risposta).
  // Unità: tutti i numeri nella stessa unità ("3.07 billion" e "930 million" in milioni → 3070 e 930).
  const unit = r => { const n = r.n ?? aggAmount(r.value, false); return n === null ? r.value : (n / AGG_UNITA[o.unita]).toLocaleString("it-IT", {maximumFractionDigits: 3, useGrouping: "always"}); };
  const named = pick.map(r => { const u = o.unita && r.value ? unit(r) : r.value, value = o.modnum && u ? aggFill(o.modnum, {...r, value: u, cols: r.vcol ? {...r.cols, [r.vcol]: u} : r.cols}) : u; r = {...r, value};
    return {name: o.modello ? aggFill(o.modello, r) : (o.valore || o.modnum) && value && !raw ? r.name + " (" + value + ")" : r.name, value}; });
  return raw ? named : [...new Set(named.map(r => r.name))].join(", ");
}
// Link di Wikipedia (meglio con "#sezione"): la prima tabella della sezione (con "cerca": quella che contiene il testo)
// oppure, se non ci sono tabelle, gli elenchi puntati. Da ogni riga: il nome (prima cella con lettere) e il numero.
async function aggWikipedia(link, o = {}, raw) {
  const u = new URL(link), lang = u.hostname.split(".")[0], page = decodeURIComponent(u.pathname.replace(/^\/wiki\//, "")), dot = aggDot(lang);
  const res = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=parse&format=json&formatversion=2&origin=*&redirects=1&prop=text&page=${encodeURIComponent(page)}`);
  if (!res.ok) throw new Error();
  const j = await res.json();
  if (j.error) throw new Error("bad");
  const doc = new DOMParser().parseFromString(j.parse?.text || "", "text/html");
  const anchor = decodeURIComponent(u.hash.slice(1));
  const head = anchor ? [...doc.querySelectorAll("[id]")].find(e => e.id === anchor) : null;
  if (anchor && !head) throw new Error("bad");
  const H = "h1,h2,h3,h4,h5,h6", F = Node.DOCUMENT_POSITION_FOLLOWING, P = Node.DOCUMENT_POSITION_PRECEDING;
  const hEl = head ? head.closest(H) || head : null, lvl = h => Number(h.tagName[1]);
  const next = hEl?.matches(H) ? [...doc.querySelectorAll(H)].find(h => (hEl.compareDocumentPosition(h) & F) && lvl(h) <= lvl(hEl)) : null;
  const inSec = el => !hEl || ((hEl.compareDocumentPosition(el) & F) && (!next || (next.compareDocumentPosition(el) & P)));
  const want = o.cerca ? edKey(o.cerca) : "";
  // Prima le tabelle con almeno due colonne di titolo (le legende tipo "Key / † = …" no), poi quelle senza titoli.
  // Titolo di colonna: testo, o il nome dell'immagine (le medaglie "Oro / Totale" sono figure).
  const headKey = c => edKey(c.textContent + " " + [...c.querySelectorAll("img[alt]")].map(i => i.alt).join(" "));
  // Titoli su più righe ("Est. costs" sopra "Unadjusted | 2025 inflation"): ogni colonna li unisce tutti.
  const headsOf = t => {
    const hr = [];
    for (const r of t.rows) { if (r.querySelector("td")) break; hr.push(r); }
    const g = aggGrid(hr), n = Math.max(0, ...g.map(r => r.length));
    return Array.from({length: n}, (_, i) => [...new Set(g.map(r => r[i]).filter(Boolean))].map(headKey).join(" ").trim());
  };
  const all = [...doc.querySelectorAll("table")].filter(t => !t.parentElement.closest("table") && t.querySelector("td") && inSec(t));
  const tables = [...all.filter(t => headsOf(t).length >= 2), ...all.filter(t => headsOf(t).length === 0)];
  const hasCols = t => [o.nome, o.colonna].filter(Boolean).every(c => headsOf(t).some(h => h.includes(edKey(c))));
  const table = tables.find(t => (!want || edKey(t.textContent).includes(want)) && hasCols(t)) || tables.find(t => !want || edKey(t.textContent).includes(want));
  const rows = [];
  if (table) {
    table.querySelectorAll(AGG_HIDE).forEach(e => e.remove());
    const trs = [...table.rows], heads = headsOf(table);
    const grid = aggGrid(trs);
    for (const [ri, r] of trs.entries()) {
      if (!r.querySelector("td")) continue;
      const cells = grid[ri], texts = cells.map(c => aggClean(c?.textContent));
      const nc = o.nome ? heads.findIndex(h => h.includes(edKey(o.nome))) : -1;
      const ni = nc >= 0 && /\p{L}/u.test(texts[nc] || "") ? nc : texts.findIndex(t => /\p{L}{2}/u.test(t));
      if (ni < 0) continue;
      // Senza «Colonna del numero» vale la colonna scritta nel modello del numero ({Monthly active users} milioni).
      const vc = o.colonna || [...String(o.modnum || "").matchAll(/\{([^{}]+)\}/g)].map(x => x[1]).find(k => !/^(numero|nome)$/i.test(k.trim()));
      let vi = vc ? heads.findIndex(h => h.includes(edKey(vc))) : -1;
      if (vi < 0) vi = texts.findIndex((t, i) => i > ni && /^[\d.,\s]+(\(.*\))?$/.test(t));
      // Bandiera: "Emirati Arabi Uniti (bandiera)" / "Flag of Italy" → il paese.
      const flag = o.bandiera ? [...(cells[ni]?.querySelectorAll("img[alt]") || [])].map(i => aggClean(i.alt.replace(/\(bandiera\)|^bandiera (d[ei]ll?[ae']?|d[ei])\s*|^flag of (the )?/gi, ""))).find(Boolean) : "";
      if (o.bandiera && !flag) continue;
      const cols = {};
      heads.forEach((h, i) => { if (h && !(h in cols)) cols[h] = /^\d+(?:[.,]\d+)*$/.test(texts[i] || "") ? aggFmt(texts[i], dot) : texts[i] || ""; });
      rows.push({name: flag || texts[ni], bold: !!cells[ni]?.querySelector("b, strong"), value: vi >= 0 ? aggFmt(texts[vi], dot) : "", n: vi >= 0 ? aggAmount(texts[vi], dot) : null, vcol: vi >= 0 ? heads[vi] : "", text: edKey(texts.join(" ")), all: cells.map(c => c?.textContent || "").join(" "), cols});
    }
  } else {
    const allH = [...doc.querySelectorAll(H)];
    const allT = [...doc.querySelectorAll(H + ", dt")];
    for (const li of doc.querySelectorAll("li")) {
      if (!inSec(li) || li.closest(".toc, #toc, .navbox, .reflist, .references, .mw-references-wrap")) continue;
      li.querySelectorAll(AGG_HIDE).forEach(e => e.remove());
      // Sottotitolo sopra la riga: se inizia con un numero ("13 edizioni") è quello il numero della riga.
      const sub = allH.filter(h => h.compareDocumentPosition(li) & F).pop(), subNum = sub && /^\d+\s+\p{L}/u.test(aggClean(sub.textContent)) ? aggFmt(sub.textContent, dot) : "";
      // Riga che inizia con un link ("Pippo Baudo nel 1968, 1984…"): il nome è il testo del link.
      const link = li.querySelector("a"), lt = aggClean(link?.textContent);
      // "Titolo (numero): risposta" → la risposta è dopo i due punti; "9 Juventus (2012-20)" o "Juventus: 9 volte" → il nome.
      // Titolo sopra la riga (sottotitolo o riga in grassetto "Campione del mondo più anziano"): conta per «Solo la riga che contiene».
      const tit = aggClean(allT.filter(h => h.compareDocumentPosition(li) & F).pop()?.textContent);
      const text = aggClean(li.textContent), lr = text.match(/^([^:]{2,90}):\s*([^\d\s].*)$/);
      // "Titolo: 13, Sir Alex Ferguson (Manchester United) – 1993…": il nome è il primo link dopo i due punti, il numero quello prima.
      const ci = text.indexOf(":"), after = ci > 1 && ci <= 90 ? text.slice(ci + 1) : "";
      const la = after && [...li.querySelectorAll("a")].map(a => aggClean(a.textContent)).find(t => t.length > 2 && text.indexOf(t) > ci && !text.slice(0, ci).includes(t));
      if (la && /\p{L}{2}/u.test(la) && !lr) { rows.push({name: la, bold: !!li.querySelector("b, strong"), value: aggFmt(after.slice(0, after.indexOf(la)), dot) || subNum, text: edKey(tit + " " + text), all: li.textContent}); continue; }
      const name = lr ? lr[2].split(/\s*\(/)[0].trim() : lt.length > 2 && text.replace(/^[\d\s.,:)º°ª-]+/, "").startsWith(lt) ? lt : text.replace(/^[\d\s.,:)º°ª-]+/, "").split(/\s*[(:–—]\s*|\s+-\s+/)[0].trim();
      const value = lr ? aggFmt(lr[1].match(/\(([^)]*\d[^)]*)\)/)?.[1] || lr[2], dot) : subNum || aggFmt(text, dot);
      if (/\p{L}{2}/u.test(name)) rows.push({name, bold: !!li.querySelector("b, strong"), value, text: edKey(tit + " " + text), all: li.textContent});
    }
  }
  return aggPick(rows, o, raw);
}
// Celle di ogni riga come si vedono, contando le celle unite (rowspan/colspan): "15" a pari merito vale per tutte le sue righe.
function aggGrid(trs) {
  const hold = [];
  return trs.map(r => {
    const row = [], cells = [...r.cells];
    let ci = 0, k = 0;
    while (k < cells.length || ci < hold.length) {
      if (hold[ci]?.n > 0) { row[ci] = hold[ci].c; hold[ci].n--; ci++; continue; }
      if (k >= cells.length) { ci++; continue; }
      const c = cells[k++];
      for (let j = 0; j < (c.colSpan || 1); j++, ci++) { row[ci] = c; hold[ci] = {c, n: (c.rowSpan || 1) - 1}; }
    }
    return row;
  });
}
// Wikidata: per ogni riga del risultato la colonna ?ans, se no la prima che non è un codice (preferendo le "...Label").
async function aggFetch(wd, o = {}, raw) {
  o = aggOpt(o);
  wd = String(wd).replace(/\{anno\}/gi, new Date().getFullYear());
  if (/^https?:\/\/[a-z-]+(\.m)?\.wikipedia\.org\/wiki\//i.test(String(wd).trim())) return aggWikipedia(String(wd).trim().replace(".m.wikipedia", ".wikipedia"), o, raw);
  const res = await fetch("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(aggSparql(wd)), {headers: {Accept: "application/sparql-results+json"}});
  if (res.status === 400) throw new Error("bad");
  if (!res.ok) throw new Error();
  const rows = ((await res.json()).results?.bindings || []).map(row => {
    const vals = Object.entries(row).filter(([, v]) => !/^https?:\/\/www\.wikidata\.org\/entity\//.test(v.value));
    const name = edOne((row.ans || vals.find(([k]) => /label$/i.test(k))?.[1] || vals[0]?.[1])?.value);
    const num = vals.map(([, v]) => v.value).find(v => /^-?\d+(\.\d+)?$/.test(v)) || "";
    return {name, bold: true, value: num && (num[0] === "-" ? "-" : "") + aggFmt(num, true), text: edKey(name), cols: Object.fromEntries(Object.entries(row).map(([k, v]) => [edKey(k), v.value]))};
  }).filter(r => r.name);
  return aggPick(rows, {...o, grassetto: false, valore: false}, raw);
}
// La risposta di oggi per quel gioco. Top 5: le prime 5 righe vanno nelle posizioni scelte, le altre restano come sono (cur).
async function aggFetchFor(m, wd, o, cur) {
  if (m !== 11) return aggFetch(wd, o);
  const rows = await aggFetch(wd, {...o, righe: "tutte"}, true), list = aggTopList(cur), posti = aggPosti(aggOpt(o));
  if (!rows.length) return "";
  const top = Array.from({length: 5}, (_, i) => posti.includes(i + 1) && rows[i] ? rows[i] : list[i] || {name: "", value: ""});
  // Dopo il 5°, quelli con lo stesso valore del 5° sono a pari merito.
  const v5 = rows[4]?.value, tie = !posti.includes(5) ? list.slice(5) : v5 ? rows.slice(5).filter(r => r.value === v5) : [];
  return aggTopStr([...top, ...tie]);
}
const aggDue = x => !x.controllata || Date.now() - Date.parse(x.controllata) > AGG_MONTHS * 30.5 * 864e5;
const aggDueCount = () => (agg?.items || []).filter(aggDue).length;
async function aggLoad() {
  const j = await edReadJson(AGG_PATH(), {items: []});
  const auto = {};
  for (const [m, v] of Object.entries(j.auto || {})) if (AGG_ANS[m] && (v === "sempre" || (v === "lettera" && m === "13"))) auto[m] = v;
  agg = {auto, items: (j.items || []).filter(x => ED_SPECS[x.m]).map(x => ({id: edSafeId(x.id), m: x.m, q: edOne(x.q), a: edOne(x.a), controllata: String(x.controllata || ""), wd: String(x.wd || ""), o: aggOpt(x.o), proposta: edOne(x.proposta), cambiata: String(x.cambiata || ""), ...(x.da ? {da: true} : {})})), wd: agg?.wd || {}};
  return agg;
}
const aggSave = () => edWrite(AGG_PATH(), JSON.stringify({auto: agg.auto || {}, items: agg.items}, null, 1));

// Dal modulo: segna / toglie la domanda (old = com'era prima delle modifiche).
async function aggSet(m, d, on, old, wd, o) {
  if (on === undefined) return;
  if (!agg) await aggLoad();
  const cur = aggFind(m, old || d) || aggFind(m, d);
  if (!on) { if (!cur) return; agg.items = agg.items.filter(x => x !== cur); }
  else if (cur) {
    if (wd !== undefined && (wd !== cur.wd || !aggOptSame(o, cur.o))) { cur.wd = wd; cur.o = aggOpt(o); cur.proposta = ""; }
    else if (cur.q === aggQ(m, d) && cur.a === aggA(m, d)) return;
    cur.q = aggQ(m, d); cur.a = aggA(m, d); cur.controllata = aggNow(); cur.proposta = "";
  } else agg.items.push({id: edId(), m, q: aggQ(m, d), a: aggA(m, d), controllata: aggNow(), wd: wd || "", o: aggOpt(o), proposta: "", cambiata: ""});
  await aggSave();
}

// Passaparola: la nuova risposta rispetta ancora la lettera? ("Inizia con" resta "Inizia con", "Contiene" resta "Contiene").
const aggLetterOk = (d, newA) => {
  const L = edKey(d.L).slice(0, 1), old = edKey(d.ans), n = edKey(newA);
  return !!L && (old.startsWith(L) ? n.startsWith(L) : !n.startsWith(L) && n.includes(L));
};
// Cambia la risposta in tutti i file del gioco (tutte le domande, gruppi, quiz completi) e nelle sfuse.
// ok(data) = condizione su ogni domanda trovata: se una non va, non cambia niente e restituisce -1.
async function aggReplace(x, newA, ok) {
  const m = x.m, spec = ED_SPECS[m], [qk, ak] = AGG_ANS[m], keep = edG;
  let paths = [];
  try {
    await edLoadGame(m);
    paths = spec.kind === "single" ? [edTotalePath(m), ...edG.files.map(f => f.path)] : edG.completi.map(c => c.path);
  } finally { edG = keep; }
  const top = m === 11;
  const hit = d => edKey(d[qk]) === edKey(x.q) && (top || edKey(d[ak]) === edKey(x.a));
  // Top 5: si cambiano nome e valore delle posizioni scelte; le "altre risposte valide" restano solo se il nome è lo stesso.
  const put = d => { if (top) aggTopPut(d, newA, x.o); else d[ak] = newA; };
  const docs = [];
  for (const path of paths) {
    const doc = await edReadDoc(m, path), found = doc.items.filter(it => hit(it.data));
    if (found.length) docs.push({path, doc, found});
  }
  const sf = await edReadJson(edSfusePath(m), {items: []}), sfHits = (sf.items || []).filter(s => s.data && hit(s.data));
  if (ok && [...docs.flatMap(d => d.found.map(it => it.data)), ...sfHits.map(s => s.data)].some(d => !ok(d, newA))) return -1;
  // Prima controllo tutti i file, poi scrivo: niente cambi a metà.
  const out = docs.map(({path, doc, found}) => {
    found.forEach(it => put(it.data));
    const text = edDocText(spec, doc.comments, doc.header, doc.items.map(it => it.data), doc.cats);
    edCheck(spec, text, path.split("/").pop());
    return [path, text];
  });
  for (const [path, text] of out) await edWrite(path, text);
  if (sfHits.length) { sfHits.forEach(s => put(s.data)); await edWrite(edSfusePath(m), JSON.stringify(sf, null, 1)); }
  return out.length + (sfHits.length ? 1 : 0);
}

// Le domande cancellate (non più in nessun file del gioco: completi, tutte le domande, gruppi, bozze, sfuse)
// escono dall'elenco. Se un file non si legge, quel gioco non si tocca (meglio una in più che una persa).
async function aggPrune() {
  if (!agg?.items.length) return 0;
  const keep = edG, keepEd = ed, gone = new Set();
  try {
    for (const m of new Set(agg.items.map(x => x.m))) {
      try {
        const spec = ED_SPECS[m];
        ed = {...keepEd, m};   // edReadBozza/edReadDoc leggono il gioco da ed.m
        await edLoadGame(m);
        const paths = spec.kind === "single" ? [edTotalePath(m), ...edG.files.map(f => f.path)] : edG.completi.map(c => c.path);
        const datas = [];
        for (const p of paths) datas.push(...(await edReadDoc(m, p)).items.map(it => it.data));
        for (const b of edG.bozze) { if (b.broken) throw new Error(); datas.push(...(await edReadBozza(b.path)).items.map(it => it.data)); }
        datas.push(...edG.sfuse.items.map(it => it.data));
        const have = new Set(datas.map(d => edKey(aggQ(m, d))));
        agg.items.filter(x => x.m === m && !have.has(edKey(x.q))).forEach(x => gone.add(x));
      } catch {}
    }
  } finally { edG = keep; ed = keepEd; }
  if (gone.size) { agg.items = agg.items.filter(x => !gone.has(x)); aggShown = null; await aggSave(); }
  return gone.size;
}

// Wikidata: per le domande con una ricerca, la risposta di oggi (serve internet). Se è diversa resta scritta
// nel riquadro (proposta) finché non confermi o scrivi la tua. Ogni AGG_AUTO_DAYS giorni si controlla da solo.
const AGG_AUTO_DAYS = 7, AGG_LAST = "frugames-dinamiche-ultimo";
let aggWdBusy = false;
const aggLastCheck = () => { try { return localStorage.getItem(AGG_LAST) || ""; } catch { return ""; } };
const aggAutoDue = () => !aggLastCheck() || Date.now() - Date.parse(aggLastCheck()) > AGG_AUTO_DAYS * 864e5;
// Controlla una domanda: true = cambiata (controllata ora, nuova risposta trovata o cambiata da sola), null = sito non raggiungibile.
// Se per il gioco è scelto il cambio automatico (agg.auto), la risposta nuova si scrive da sola nei file.
async function aggCheckOne(x) {
  delete agg.wd[x.id];
  try {
    const v = await aggFetchFor(x.m, x.wd, x.o, x.a);
    if (!v) { agg.wd[x.id] = {error: "Non ho trovato la risposta nella pagina: controlla il link e le opzioni"}; return false; }
    if (aggSameFor(x.m, v, x.a)) { x.controllata = aggNow(); x.proposta = ""; agg.wd[x.id] = {value: v, same: true}; return true; }
    // Cambio da solo: impostato per tutto il gioco, oppure per questa domanda (x.da).
    const mode = agg.auto?.[x.m] || (x.da ? "sempre" : "");
    if (mode && AGG_ANS[x.m]) {
      try {
        const n = await aggReplace(x, v, mode === "lettera" ? aggLetterOk : null);
        if (n > 0) { x.cambiata = aggNow() + "|" + x.a; x.a = v; x.controllata = aggNow(); x.proposta = ""; return true; }
        if (n === -1) agg.wd[x.id] = {error: "La nuova risposta non rispetta la stessa lettera: decidi tu"};
      } catch (e) { agg.wd[x.id] = {error: "Non ho potuto cambiarla da sola: " + (e?.message || e)}; }
    }
    if (x.proposta === v) return false;
    x.proposta = v; return true;
  } catch (e) {
    agg.wd[x.id] = {error: e?.message === "bad" ? "Il link non funziona (pagina o sezione non trovata): controllalo" : "Il sito non risponde (manca internet?)"};
    return e?.message === "bad" ? false : null;
  }
}
async function aggCheckWd() {
  if (aggWdBusy || !agg) return;
  aggWdBusy = true;
  agg.wd = {};
  if (ed.view === "agg") edRender();
  let changed = false, ok = 0;
  for (const x of agg.items.filter(x => x.wd)) {
    const r = await aggCheckOne(x);
    if (r !== null) ok++;
    changed ||= !!r;
  }
  if (ok) try { localStorage.setItem(AGG_LAST, new Date().toISOString()); } catch {}
  if (changed) try { await aggSave(); } catch {}
  aggWdBusy = false;
  if (ed.view === "agg" || ed.view === "home") edRender();
}
// All'avvio (PC, tablet, telefono): se sono passati 7 giorni dall'ultimo controllo, si controlla da solo.
async function aggAuto() {
  if (!SERVED || !aggAutoDue()) return;
  try { if (!agg) await aggLoad(); await aggCheckWd(); } catch {}
}

// Filtri e ordine dell'elenco. L'elenco si "congela" (quali domande e in che ordine) quando entri nella pagina o cambi
// filtro/ordine: così "Controlla", "Ancora giusta"… non spostano né fanno sparire la domanda che stai guardando.
let aggView = {filtro: "", gioco: "", ordine: ""}, aggShown = null;
const AGG_FILTRI = [["", "Tutte"], ["due", "Da ricontrollare"], ["nuova", "Con una nuova risposta trovata"], ["cambiata", "Cambiate da sole"],
  ["link", "Si controllano da sole (🌐)"], ["da", "Si aggiornano da sole (🤖)"], ["mano", "Da controllare a mano (✋)"], ["errore", "Con il link che non funziona"]];
const AGG_ORDINI = [["", "Default (ordine in cui sono state segnate)"], ["gioco", "Per gioco"], ["az", "Domanda A→Z"], ["za", "Domanda Z→A"],
  ["vecchi", "Controllate da più tempo prima"], ["recenti", "Controllate da poco prima"]];
const aggFiltroOk = (x, f) => !f || (f === "due" ? aggDue(x) : f === "nuova" ? !!x.proposta : f === "cambiata" ? !!x.cambiata
  : f === "da" ? !!x.wd && !!(x.da || agg.auto[x.m]) : f === "link" ? !!x.wd : f === "mano" ? !x.wd : f === "errore" ? !!agg.wd[x.id]?.error : true);
function aggList() {
  const key = JSON.stringify(aggView);
  if (!aggShown || aggShown.key !== key) {
    const list = agg.items.filter(x => aggFiltroOk(x, aggView.filtro) && (!aggView.gioco || x.m === Number(aggView.gioco)));
    const byQ = (a, b) => a.q.localeCompare(b.q, "it", {sensitivity: "base"}), o = aggView.ordine;
    if (o === "gioco") list.sort((a, b) => gameTitle(a.m).localeCompare(gameTitle(b.m), "it") || byQ(a, b));
    else if (o === "az") list.sort(byQ);
    else if (o === "za") list.sort((a, b) => byQ(b, a));
    else if (o === "vecchi") list.sort((a, b) => a.controllata.localeCompare(b.controllata));
    else if (o === "recenti") list.sort((a, b) => b.controllata.localeCompare(a.controllata));
    aggShown = {key, ids: list.map(x => x.id)};
  }
  const byId = new Map(agg.items.map(x => [x.id, x]));
  return aggShown.ids.map(id => byId.get(id)).filter(Boolean);
}
const aggViewHtml = () => {
  const games = [...new Set(agg.items.map(x => x.m))].sort((a, b) => gameTitle(a).localeCompare(gameTitle(b), "it"));
  const opt = (v, label, cur) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${edEsc(label)}</option>`;
  return `<div class="agg-view">
    <label>Mostra <select class="g3-input ed-inline" data-agg-view="filtro">${AGG_FILTRI.map(([v, l]) => opt(v, `${l} (${agg.items.filter(x => aggFiltroOk(x, v)).length})`, aggView.filtro)).join("")}</select></label>
    <label>Gioco <select class="g3-input ed-inline" data-agg-view="gioco">${opt("", "Tutti i giochi", aggView.gioco)}${games.map(m => opt(m, `${gameTitle(m)} (${agg.items.filter(x => x.m === m).length})`, aggView.gioco)).join("")}</select></label>
    <label>Ordina <select class="g3-input ed-inline" data-agg-view="ordine">${AGG_ORDINI.map(([v, l]) => opt(v, l, aggView.ordine)).join("")}</select></label>
  </div>`;
};
document.addEventListener("change", event => {
  const t = event.target;
  if (!t.matches?.("[data-agg-view]")) return;
  aggView[t.dataset.aggView] = t.value; aggShown = null;
  edRender();
});

let aggFindText = "";
const aggFindOk = x => !aggFindText.trim() || edKey(aggFindText).split(" ").every(w => edKey(x.q + " " + x.a + " " + gameTitle(x.m)).includes(w));
// Ricerca nelle domande del gioco: si aggiorna mentre scrivi (dopo una piccola pausa), senza Invio.
document.addEventListener("input", event => {
  const t = event.target;
  if (t.id !== "ed-search") return;
  clearTimeout(edSearchTimer);
  edSearchTimer = setTimeout(async () => {
    const q = t.value;
    if (edBusy) return;
    try { await edRunSearch(q); } catch (e) { edErr = e?.message || String(e); edRender(); return; }
    // Si cambiano solo i risultati: il campo resta quello (sul tablet la tastiera non si chiude).
    const body = activeView?.querySelector(".ed-game-body"), btns = activeView?.querySelector(".ed-search-btns");
    if (!body || t.value !== q) return;
    body.innerHTML = edGameBody();
    if (btns) btns.innerHTML = edSearchBtns();
  }, 250);
});
document.addEventListener("input", event => {
  const t = event.target;
  if (!t.matches?.("[data-agg-find]")) return;
  aggFindText = t.value;
  const words = edKey(t.value).split(" ").filter(Boolean);
  let n = 0;
  activeView?.querySelectorAll(".agg-card").forEach(c => { const ok = words.every(w => c.dataset.find.includes(w)); c.hidden = !ok; n += ok; });
  const none = activeView?.querySelector(".agg-none"); if (none) none.hidden = n > 0;
});

function aggHtml() {
  if (!agg) return `<div class="ed-empty">Carico…</div>`;
  const list = aggList();
  const nWd = agg.items.filter(x => x.wd).length, last = aggLastCheck();
  const card = x => {
    const err = agg.wd[x.id]?.error, due = aggDue(x), one = !!AGG_ANS[x.m], p = x.proposta;
    // Uguale ma scritta in un altro modo (es. 21700 / 21.700, o con un modello nuovo): si può usare lo stesso.
    const sv = agg.wd[x.id]?.same && agg.wd[x.id].value !== x.a ? agg.wd[x.id].value : "";
    return `<div class="ed-card agg-card ${p ? "is-new" : due ? "is-due" : ""}" data-find="${edEsc(edKey(x.q + " " + x.a + " " + gameTitle(x.m)))}" ${aggFindOk(x) ? "" : "hidden"}>
      <div class="ed-card-text"><small>${gameIcon(x.m)} ${edEsc(gameTitle(x.m))}${x.wd ? " · 🌐 si controlla da sola" + (x.da || agg.auto[x.m] ? " e si aggiorna da sola" : "") : " · ✋ da controllare a mano"}</small>
        <strong>${edEsc(x.q)}</strong>
        ${one ? `<span>Risposta: <b>${edEsc(aggShowA(x.m, x.a) || "(vuota)")}</b></span>` : ""}
        <small>${due ? `<span class="agg-due">⏳ Da ricontrollare</span> · ` : ""}${x.controllata ? "Controllata il " + aggWhen(x.controllata) : "Mai controllata"}</small>
        ${x.cambiata ? `<div class="agg-auto-done">🔄 Cambiata da sola il ${edEsc(aggWhen(x.cambiata.split("|")[0]))} (prima era: <b>${edEsc(x.cambiata.split("|").slice(1).join("|"))}</b>). «✔ Ancora giusta» per toglierlo.</div>` : ""}
        ${aggNote?.id === x.id ? `<small class="agg-note ${aggNote.bad ? "is-bad" : ""}">${edEsc(aggNote.text)}</small>` : ""}
        ${err ? `<small class="agg-wd">🌐 ${edEsc(err)}</small>` : agg.wd[x.id]?.same ? `<small class="agg-wd is-same">🌐 Controllata adesso: la pagina dice «${edEsc(agg.wd[x.id].value)}» ✓ uguale alla risposta${sv && one ? " (scritta in modo diverso: «Cambia» per usare questa)" : ""}</small>` : x.wd && aggWdBusy ? `<small class="agg-wd">🌐 Controllo in corso…</small>` : ""}
        ${p ? `<div class="agg-found">🌐 Nuova risposta trovata: <b>${edEsc(aggShowA(x.m, p))}</b><br><small>Confermala così o correggila e premi «✔ Conferma il cambio».</small></div>` : ""}
        ${one ? `<span class="agg-new"><input class="g3-input ed-inline" type="text" data-agg-new="${x.id}" value="${edEsc(p || sv)}" placeholder="Scrivi la nuova risposta" autocomplete="off"><button class="plain-button ${p ? "confirm" : ""}" type="button" data-ed="agg-set" data-id="${x.id}">${p ? "✔ Conferma il cambio" : "Cambia"}</button></span>` : ""}
        <details class="agg-link"><summary>🌐 ${x.wd ? "Cambia il link del controllo automatico" : "Aggiungi un link per il controllo automatico"}</summary>
          <span class="agg-new"><input class="g3-input ed-inline" type="text" data-agg-link="${x.id}" value="${edEsc(x.wd)}" placeholder="Link di Wikipedia (con #sezione) o di query.wikidata.org" autocomplete="off">
          <button class="plain-button" type="button" data-ed="agg-link" data-id="${x.id}">💾 Salva e controlla</button></span>
          ${aggOptHtml(x.o, x.m)}
          <small class="agg-help">Lascia vuoto e salva per togliere il controllo automatico.</small></details>
      </div>
      <div class="ed-card-actions">
        ${x.wd && AGG_ANS[x.m] && !agg.auto[x.m] ? `<button class="plain-button ${x.da ? "is-on" : ""}" type="button" data-ed="agg-da" data-id="${x.id}" title="Se il controllo trova una risposta nuova, la scrive da sola nei file del gioco">🤖 Si aggiorna da sola: ${x.da ? "sì" : "no"}</button>` : ""}
        ${x.wd ? "" : `<a class="plain-button" href="https://www.google.com/search?q=${encodeURIComponent(x.q)}" target="_blank" rel="noopener noreferrer">🔎 Cerca su Google</a>`}
        ${x.wd ? `<button class="plain-button" type="button" data-ed="agg-one" data-id="${x.id}" ${aggWdBusy ? "disabled" : ""}>🌐 Controlla</button>` : ""}
        <button class="plain-button" type="button" data-ed="agg-ok" data-id="${x.id}">${p ? "✕ Tengo la mia" : "✔ Ancora giusta"}</button>
        <button class="plain-button" type="button" data-ed="agg-open" data-id="${x.id}">Apri</button>
        <button class="plain-button" type="button" data-ed="agg-del" data-id="${x.id}" title="Toglie la domanda da questo elenco (la domanda resta nel gioco)">✕</button>
      </div></div>`;
  };
  return `<h2 class="ed-title">⏳ Risposte dinamiche</h2>
    <p class="ed-help">Le domande segnate nel modulo come «⏳ Risposta dinamica». Dopo ${AGG_MONTHS} mesi tornano «da ricontrollare».
      Quelle con 🌐 (${nWd} su ${agg.items.length}) si controllano da sole su Wikipedia/Wikidata ogni ${AGG_AUTO_DAYS} giorni, all'avvio, se c'è internet:
      se la risposta è cambiata la trovi scritta qui sotto e decidi tu. Le altre (✋) vanno controllate a mano.
      «Cambia» / «Conferma» scrive la risposta nuova in tutti i file del gioco.</p>
    <div class="agg-bar"><button class="plain-button confirm" type="button" data-ed="agg-wd" ${aggWdBusy || !nWd ? "disabled" : ""}>🔄 Controlla tutte ora</button>
      <small>${aggWdBusy ? "Controllo in corso…" : last ? "Ultimo controllo automatico: " + new Date(last).toLocaleString("it-IT", {dateStyle: "short", timeStyle: "short"}) : "Mai controllate"}</small></div>
    ${aggAutoHtml()}
    ${agg.items.length ? aggViewHtml() : ""}
    ${list.length ? `<input class="g3-input agg-search" type="search" data-agg-find value="${edEsc(aggFindText)}" placeholder="🔍 Cerca nelle domande e nelle risposte" autocomplete="off">
      <div class="ed-cards">${list.map(card).join("")}</div><div class="ed-empty agg-none" ${list.some(aggFindOk) ? "hidden" : ""}>Nessuna domanda trovata.</div>` : agg.items.length ? `<div class="ed-empty">Nessuna domanda con questo filtro.</div>` : `<div class="ed-empty">Nessuna domanda segnata. Nel modulo di una domanda spunta «⏳ Risposta dinamica».</div>`}`;
}
const aggButtonHtml = () => {
  if (!SERVED) return "";
  if (!agg) { aggLoad().then(() => { if (ed.view === "home") edRender(); }).catch(() => {}); return ""; }
  const n = aggDueCount(), p = agg.items.filter(x => x.proposta).length, c = agg.items.filter(x => x.cambiata).length;
  return `<div class="agg-home"><button class="plain-button ${n || p || c ? "confirm" : ""}" type="button" data-ed="agg-list">⏳ Risposte dinamiche${p ? ` · <b>${p}</b> ${p === 1 ? "nuova risposta trovata" : "nuove risposte trovate"}` : ""}${c ? ` · <b>${c}</b> ${c === 1 ? "cambiata da sola" : "cambiate da sole"}` : ""}${n ? ` · <b>${n}</b> da ricontrollare` : ""}${!n && !p ? ` (${agg.items.length})` : ""}</button>
    <button class="plain-button" type="button" data-look="open">🎨 Stile e colori dell'app</button></div>`;
};
const aggFlagHtml = (m, d, on, wd, test, o) => {
  const cur = aggFind(m, d);
  wd = wd ?? cur?.wd ?? ""; o = o ?? cur?.o ?? {};
  return `<label class="ed-check agg-flag"><input type="checkbox" data-agg-flag ${(on ?? !!cur) ? "checked" : ""}> ⏳ Risposta dinamica (cambia nel tempo): ricordami di ricontrollarla</label>
    <div class="agg-wdrow"><span class="agg-new"><input class="g3-input ed-inline" type="text" data-agg-wdlink value="${edEsc(wd)}" placeholder="🌐 Link di Wikipedia o di query.wikidata.org (facoltativo: per il controllo automatico)" autocomplete="off">
      <button class="plain-button" type="button" data-ed="agg-try">🌐 Controlla</button></span>
      ${aggOptHtml(o, m)}
      ${test ? `<small class="agg-wd ${test.error ? "" : test.same ? "is-same" : "is-diff"}">${test.error ? edEsc(test.error) : `Oggi la risposta è: <b>${edEsc(aggShowA(m, test.value))}</b>${test.value === aggA(m, edForm?.data || d) ? " ✓ è già questa la risposta nel modulo" : test.same ? " ✓ uguale alla risposta, ma scritta in modo diverso" : " — diversa dalla risposta scritta"}`}</small>${!test.error && (!test.same || test.value !== aggA(m, edForm?.data || d)) ? ` <button class="plain-button confirm" type="button" data-ed="agg-use">⬇ Usa questa risposta</button>` : ""}` : ""}
      <small class="agg-help">Wikipedia: nell'indice della pagina clicca il titolo della sezione con la tabella (il link nella barra degli indirizzi finisce con «#nome_sezione») e copia il link: la risposta è il nome nella prima riga della tabella (o del primo elenco puntato, se non c'è una tabella; con ⚙ Opzioni scegli altre righe, il grassetto o il numero). Oppure una ricerca di query.wikidata.org (prima riga: colonna <code>?ans</code> o la prima con un nome).</small></div>`;
};

// Il risultato di un pulsante del riquadro si scrive nel riquadro stesso (in cima alla pagina non si vede).
let aggNote = null;
function aggToCard(id) {
  const text = edErr || edWarn.join(" ") || edMsg;
  if (!text) return;
  aggNote = {id, text, bad: !!(edErr || edWarn.length)}; edErr = ""; edWarn = []; edMsg = "";
  edRender();
}
function aggOneMsg(x, pre) {
  const err = agg.wd[x.id]?.error;
  if (err) { edMsg = ""; edWarn = [pre + err]; }
  else if (x.cambiata.startsWith(aggToday())) edMsg = pre + `la risposta è cambiata da sola in «${x.a}».`;
  else edMsg = pre + (x.proposta ? `la pagina dice «${x.proposta}», diversa dalla risposta. Decidi qui sotto.` : "la risposta è giusta (controllata adesso).");
}
// Cambio automatico per gioco (si salva appena lo scegli).
document.addEventListener("change", event => {
  const t = event.target;
  if (!t.matches?.("[data-agg-auto]") || !agg) return;
  if (t.value) agg.auto[t.dataset.aggAuto] = t.value; else delete agg.auto[t.dataset.aggAuto];
  aggSave().then(() => { edMsg = "Scelta salvata."; edRender(); }).catch(e => { edErr = e?.message || String(e); edRender(); });
});
let aggOptOpen = false;   // ⚙ Opzioni chiuse finché non le apri (poi restano aperte quando la pagina si ridisegna)
document.addEventListener("toggle", ev => { if (ev.target.matches?.(".agg-optbox")) aggOptOpen = ev.target.open; }, true);
const aggOptHtml = (o = {}, m) => `<details class="agg-optbox" ${aggOptOpen ? "open" : ""}><summary>⚙ Opzioni (ordine, righe, colonne, grassetto, numero, modelli, testo da cercare o da escludere)</summary><div class="agg-opts">
    ${m === 11 ? `<label>Posizioni che si aggiornano <input class="g3-input ed-inline" type="text" data-agg-o="posti" value="${edEsc(o.posti || "")}" placeholder="es. 1, 2, 5 (vuoto = tutta la classifica)" autocomplete="off"></label>
    <small class="agg-help">Top 5: le prime 5 righe della tabella vanno al 1°…5° posto (nome e «Colonna del numero» come valore). Le posizioni non scritte qui restano come sono.</small>` : ""}
    <label>Ordine <select class="g3-input ed-inline" data-agg-o="ordina"><option value="">come nella pagina</option><option value="giu" ${o.ordina === "giu" ? "selected" : ""}>per numero, dal più grande</option><option value="su" ${o.ordina === "su" ? "selected" : ""}>per numero, dal più piccolo</option></select></label>
    <label>Numero in <select class="g3-input ed-inline" data-agg-o="unita"><option value="">come nella pagina</option>${["mila", "milioni", "miliardi"].map(u => `<option value="${u}" ${o.unita === u ? "selected" : ""}>${u}</option>`).join("")}<option value="intero" ${o.unita === "intero" ? "selected" : ""}>per intero (es. 3.070.000.000)</option></select></label>
    <small class="agg-help">Numero in: tiene conto di million/billion della pagina e mette tutti i numeri nella stessa unità (es. in milioni: 3.07 billion → 3070, 930 million → 930).</small>
    ${m === 11 ? "" : `<label>Righe <select class="g3-input ed-inline" data-agg-o="righe"><option value="">solo la prima</option><option value="pari" ${o.righe === "pari" ? "selected" : ""}>la prima e quelle a pari merito (stesso numero)</option><option value="tutte" ${o.righe === "tutte" ? "selected" : ""}>tutte</option><option value="ultima" ${o.righe === "ultima" ? "selected" : ""}>solo l'ultima</option></select></label>`}
    <label class="ed-check"><input type="checkbox" data-agg-o="bandiera" ${o.bandiera ? "checked" : ""}> il nome è il paese della bandiera (nella colonna del nome)</label>
    <label class="ed-check"><input type="checkbox" data-agg-o="grassetto" ${o.grassetto ? "checked" : ""}> solo i nomi in grassetto</label>
    <label class="ed-check"><input type="checkbox" data-agg-o="valore" ${o.valore ? "checked" : ""}> risposta con il numero: «Nome (numero)»</label>
    <label>Colonna del nome <input class="g3-input ed-inline" type="text" data-agg-o="nome" value="${edEsc(o.nome || "")}" placeholder="titolo della colonna, es. Owner (vuoto = la prima con un nome)" autocomplete="off"></label>
    <label>Colonna del numero <input class="g3-input ed-inline" type="text" data-agg-o="colonna" value="${edEsc(o.colonna || "")}" placeholder="es. Totale (vuoto = la prima con numeri)" autocomplete="off"></label>
    <label>Modello della risposta <input class="g3-input ed-inline" type="text" data-agg-o="modello" value="${edEsc(o.modello || "")}" placeholder="es. {Calciatore} ({Da} → {A}, {Anno})" autocomplete="off"></label>
    <small class="agg-help">Modello (facoltativo): scrivi la risposta come la vuoi, con tra graffe il titolo della colonna della tabella (basta una parte del titolo); {nome} = il nome, {numero} = il numero. Con Wikidata: il nome della colonna della ricerca.</small>
    <label>Modello del numero <input class="g3-input ed-inline" type="text" data-agg-o="modnum" value="${edEsc(o.modnum || "")}" placeholder="es. {numero} milioni" autocomplete="off"></label>
    <small class="agg-help">Modello del numero (facoltativo): come scrivere il numero, es. «{numero} milioni»; tra graffe anche il titolo di una colonna (quella del numero dà il numero solo, senza million/billion: usa «Numero in»). Se lo scrivi, la risposta diventa «Nome (numero)».</small>
    <label>Escludi le righe che contengono <input class="g3-input ed-inline" type="text" data-agg-o="escludi" value="${edEsc(o.escludi || "")}" placeholder="es. † (vuoto = nessuna)" autocomplete="off"></label>
    <label>Solo la riga che contiene <input class="g3-input ed-inline" type="text" data-agg-o="cerca" value="${edEsc(o.cerca || "")}" placeholder="es. scudetti (vuoto = qualsiasi)" autocomplete="off"></label>
  </div></details>`;
const aggOptRead = box => { const o = {}; box?.querySelectorAll("[data-agg-o]").forEach(e => { o[e.dataset.aggO] = e.type === "checkbox" ? e.checked : e.value; }); return aggOpt(o); };
const aggAutoHtml = () => {
  const games = Object.keys(AGG_ANS).map(Number).filter(m => agg.items.some(x => x.m === m));
  if (!games.length) return "";
  return `<details class="agg-auto"><summary>⚙ Cambio automatico delle risposte, per gioco</summary>
    <p class="agg-help">Quando il controllo trova una risposta diversa: «Chiedi a me» la scrive nel riquadro e decidi tu; «Cambiala da sola» la scrive subito nei file del gioco
      (nel riquadro resta scritto cosa è cambiato).</p>
    ${games.map(m => `<label class="agg-autorow">${gameIcon(m)} ${edEsc(gameTitle(m))} <select class="g3-input ed-inline" data-agg-auto="${m}">
      <option value="">Chiedi a me</option><option value="sempre" ${agg.auto[m] === "sempre" ? "selected" : ""}>Cambiala da sola</option>
      ${m === 13 ? `<option value="lettera" ${agg.auto[m] === "lettera" ? "selected" : ""}>Da sola se resta la stessa lettera, se no chiedi</option>` : ""}</select></label>`).join("")}
  </details>`;
};

// "Apri" porta alla domanda nel suo gioco: «← Risposte dinamiche» (e il tasto Indietro) riporta all'elenco.
let aggBack = false;
async function aggAction(act, ds) {
  const x = agg?.items.find(i => i.id === ds.id);
  // Dalla schermata dell'editor l'elenco si riordina; tornando da «Apri» resta com'era.
  if (act === "agg-list") { if (!aggBack) aggShown = null; aggBack = false; await edGo({view: "agg"}); return; }
  if (act === "agg-wd") { await aggCheckWd(); return; }
  if (!x) return;
  if (act === "agg-ok") { x.controllata = aggNow(); x.proposta = ""; x.cambiata = ""; await aggSave(); edMsg = "Segnata come controllata adesso."; }
  else if (act === "agg-one") { edMsg = "Controllo in corso…"; edRender(); await aggCheckOne(x); await aggSave(); aggOneMsg(x, ""); }
  else if (act === "agg-link") {
    const inp = activeView.querySelector(`[data-agg-link="${CSS.escape(x.id)}"]`);
    x.wd = edOne(inp?.value); x.o = aggOptRead(inp?.closest(".agg-link"));
    x.proposta = ""; delete agg.wd[x.id];
    if (x.wd) { edMsg = "Controllo in corso…"; edRender(); await aggCheckOne(x); }
    await aggSave();
    if (!x.wd) edMsg = "Link tolto: questa domanda ora si controlla a mano.";
    else aggOneMsg(x, "Link salvato: ");
  }
  else if (act === "agg-da") {
    if (x.da) delete x.da; else x.da = true;
    await aggSave();
    edMsg = x.da ? "Da ora, se il controllo trova una risposta nuova, la cambia da sola (e te lo scrive qui)." : "Da ora la risposta nuova te la propone e decidi tu.";
  }
  else if (act === "agg-del") { if (!await fruConfirm("Togliere questa domanda dall'elenco? La domanda resta nel gioco.")) return; agg.items = agg.items.filter(i => i !== x); await aggSave(); }
  else if (act === "agg-open") { aggBack = true; await edGo({view: "game", m: x.m, tab: edTabList(x.m)[0][0], reload: true}); await edRunSearch(x.q); }
  else if (act === "agg-set") {
    const newA = edOne(activeView.querySelector(`[data-agg-new="${CSS.escape(x.id)}"]`)?.value);
    if (!newA) { edErr = "Scrivi la nuova risposta."; edRender(); return; }
    if (newA === x.a) { x.controllata = aggNow(); x.proposta = ""; await aggSave(); edMsg = "È la stessa risposta: segnata come controllata adesso."; }
    else {
      const n = await aggReplace(x, newA);
      if (!n) edWarn = [`Non ho trovato «${x.q}» con la risposta «${x.a}» nei file del gioco: forse è già stata cambiata. Usa «Apri».`];
      else { edMsg = `Risposta cambiata in «${aggShowA(x.m, newA)}» (${n === 1 ? "1 file" : n + " file"}).`; x.a = newA; x.controllata = aggNow(); x.proposta = ""; x.cambiata = ""; await aggSave(); }
    }
  }
  edRender();
}

/* ---------- Prova di una bozza (Jeopardy, Logic puzzle) o di un personaggio (Carriere) ---------- */
function edStartProva(m, text, name) {
  if (m === 4) { jp = parseJeopardy(text, name); jp.file = "__prova__"; try { localStorage.removeItem(JP_SAVE + "__prova__"); } catch {} }
  else if (m === 12) { delete lgSaved.__prova__; lgOpen(parseLogic(text, name), "__prova__"); }
  else if (m === 1) { people = parsePeople(text); fileName = name; }
  edProvaOn = true; edForm = null; edModal = null;
  area = "play"; mode = m; errorMessage = "";
  if (m === 4) { jpPrepareSetup(); step = 0; renderFull(1); }
  else if (m === 12) { step = 0; renderFull(1); }
  else { step = -1; startGame(m); }
}
// Chiamata dal «←» dei giochi durante una prova: si torna all'editor.
function edProvaBack() {
  if (!edProvaOn) return false;
  edProvaOn = false;
  delete lgSaved.__prova__;
  try { localStorage.removeItem(JP_SAVE + "__prova__"); } catch {}
  area = "write"; step = -1; errorMessage = "";
  renderFull(-1);
  return true;
}

/* ---------- Azioni ---------- */
async function edGo(next) {
  edErr = ""; edMsg = ""; edWarn = []; edForm = null; edModal = null;
  ed = next;
  edRender();
  if (ed.view === "agg" && SERVED) { try { await aggLoad(); const n = await aggPrune(); if (n) edMsg = n === 1 ? "Tolta dall'elenco una domanda che non c'è più nei file del gioco." : `Tolte dall'elenco ${n} domande che non ci sono più nei file del gioco.`; } catch (e) { edErr = e?.message || String(e); } edRender(); if (aggAutoDue()) aggCheckWd(); return; }
  if (ed.view === "home" || !SERVED) return;
  try {
    if (!edG || edG.m !== ed.m || ed.reload) await edLoadGame(ed.m);
    delete ed.reload;
  } catch (e) { edErr = e?.message || String(e); }
  edRender();
}

// Dal modulo di una sessione: apre il file scelto (src "" = tutte le domande) o, con src null, fa crearne uno nuovo.
// back() riporta alla sessione (pulsante «← Sessione»).
let edReturn = null;
async function edOpenForSession(m, src, back) {
  edReturn = back; area = "write"; menuPick = null; step = -1; edSel.clear();
  const spec = ED_SPECS[m], label = src ? fileShow(src.split("/").pop().replace(/\.(txt|html?)$/i, "")) : "";
  await edGo({view: "game", m, tab: src === null ? (spec.kind === "groups" ? "bozze" : "quiz") : edTabList(m)[0][0], reload: true});
  if (src === null) {
    edModal = spec.kind === "groups" ? {kind: "name", title: "Nuova bozza", label: "Nome della bozza", purpose: "bozza"}
      : {kind: "name", title: false ? "Nuovo quiz" : "Nuovo gruppo", label: false ? "Nome del quiz" : "Nome del gruppo", purpose: "sel", ok: "Crea"};
    if (spec.kind === "groups") edMsg = "Quando la bozza è pronta, confermala: poi «← Sessione» e la trovi nell'elenco.";
    edRender();
    return;
  }
  if (!src) { await edOpenDoc(await edReadDoc(m, edTotalePath(m), edCatGame(m) ? "Quiz completi" : "Tutte le domande"), "tutte"); return; }
  const doc = await edReadDoc(m, dataRoot() + "/" + src, label);
  if (edCatGame(m)) { doc.partita = true; doc.source = await edReadDoc(m, edTotalePath(m)); }
  await edGo({view: "doc", m, tab: spec.kind === "groups" ? "completi" : "quiz", doc});
}

async function edOpenDoc(doc, tab) {
  await edGo({view: "doc", m: ed.m, tab, doc});
}

async function edLeaveDoc() {
  if (ed.view === "doc" && ed.doc.type === "file" && ed.doc.dirty && !await fruConfirm("Ci sono modifiche non salvate. Uscire lo stesso?")) return false;
  return true;
}

async function edOpenForm(where, idx, data) {
  edForm = {where, idx, data: edClone(data), aggOld: idx === null ? null : edClone(data)};
  aggOptOpen = false;
  if (!agg && SERVED) try { await aggLoad(); } catch {}
  try { await edLoadImages(edSpec()); } catch {}
  edRender();
  activeView?.querySelector(".ed-form input:not([type=checkbox]), .ed-form textarea")?.focus({preventScroll: true});
}

const edIdx = ds => ds.id ? ed.doc.items.findIndex(it => it.id === ds.id) : Number(ds.i);
const edSfusaIdx = id => edG.sfuse.items.findIndex(s => s.id === id);

async function edFormSave() {
  edCollect();
  const flag = activeView?.querySelector(".ed-form [data-agg-flag]");
  if (flag && edForm) edForm.aggOn = flag.checked;
  const wdl = activeView?.querySelector(".ed-form [data-agg-wdlink]");
  if (wdl && edForm) { edForm.aggWd = wdl.value.trim(); edForm.aggO = aggOptRead(wdl.closest(".agg-wdrow")); }
  const f = edForm, spec = edSpec(), m = ed.m;
  const fail = msg => { edErr = msg; edRender(); };
  if (!edOne(spec.sum(f.data)) || (m === 12 && !edOne(f.data.answers))) return fail("Scrivi almeno il testo principale prima di salvare.");
  if (spec.pool && f.where === "doc" && !edOne(f.data.cat)) return fail(spec.catReg ? "Scegli la categoria." : "Scrivi la categoria.");
  if (m === 2) {
    const opts = (f.data.options || []).filter(o => edOne(o.name));
    const bad = opts.find(o => !/^(no|\d+)$/i.test(edOne(o.points)));
    if (bad) return fail(`«${edOne(bad.name)}»: i punti devono essere un numero oppure NO.`);
    if (!opts.some(o => /^no$/i.test(edOne(o.points)))) return fail("Serve almeno una risposta con NO: è quella che dà la scossa.");
  }
  if (spec.catReg) {
    f.data.cat = edOne(f.data.cat) ? await edRegUse(f.data.cat) : "";
    if (edOne(f.data.src)) f.data.src = await edRegUse(f.data.src);
  }
  if (m === 12 && f.where === "doc") {
    const cell = edOne(f.data.cell).toUpperCase();
    if (!/^[A-Z]\d{1,2}$/.test(cell)) return fail("Scrivi la cella, ad esempio B3.");
    const other = ed.doc.items.find((it, i) => i !== f.idx && edOne(it.data.cell).toUpperCase() === cell);
    if (other) return fail(`La cella ${cell} è già usata da «${(other.data.answers || "").split("/")[0].trim()}».`);
    f.data.cell = cell;
  }
  if (f.idx === null && !f.dupOk) {
    const dup = await edFindDup(f.data);
    if (dup) { f.dupOk = true; return fail(`Attenzione: una domanda uguale c'è già (${dup}). Premi di nuovo «Salva» per salvarla lo stesso.`); }
  }
  const toSfuse = d => spec.toSfuse ? spec.toSfuse(edClone(d)) : edClone(d);
  if (f.where === "sfuse") {
    if (f.idx === null) edG.sfuse.items.push({id: edId(), data: toSfuse(f.data), used: []});
    else edG.sfuse.items[f.idx].data = toSfuse(f.data);
    await edSaveSfuse();
  } else {
    const doc = ed.doc;
    if (f.idx === null) {
      const it = {id: edId(), from: null, data: f.data};
      if (doc.type === "bozza") {
        // Le domande nuove scritte in una bozza finiscono anche nelle sfuse (quelle del Bonanza nella loro categoria).
        const s = {id: edId(), data: toSfuse(f.data), used: [edBozzaLabel(doc.name)]};
        edG.sfuse.items.push(s);
        it.from = s.id;
        await edSaveSfuse();
      } else if (spec.kind === "secche" && !edG.sfuse.items.some(s => edKey(s.data.q) === edKey(f.data.q))) {
        // Domande secche: una domanda nuova scritta in un quiz va anche in tutte le domande.
        edG.sfuse.items.push({id: edId(), data: edClone(f.data), used: [doc.name]});
        await edSaveSfuse();
      }
      doc.items.push(it);
    } else {
      const it = doc.items[f.idx], before = it.data;
      it.data = f.data;
      // In una bozza la modifica vale anche per la sfusa da cui viene (la categoria e i punti restano quelli della sfusa).
      if (doc.type === "bozza" && it.from) {
        const s = edG.sfuse.items.find(x => x.id === it.from);
        if (s) { if (spec.pool) { for (const k in f.data) if (k !== "cat") s.data[k] = f.data[k]; } else s.data = toSfuse(f.data); await edSaveSfuse(); }
      } else if (spec.kind === "secche") {
        const s = edG.sfuse.items.find(x => edKey(x.data.q) === edKey(before.q));
        if (s) { s.data = edClone(f.data); await edSaveSfuse(); }
      }
    }
    edEnsureCats(doc);
    if (spec.pool && edOne(f.data.cat)) edView.open.add("d:" + edKey(f.data.cat));
    if (doc.type === "bozza") await edSaveBozza(doc); else await edDirty(doc);
  }
  // In un quiz completo la domanda cambia davvero solo con «💾 Salva»: anche la risposta dinamica aspetta quel momento.
  const aggArgs = [m, f.data, f.aggOn, f.aggOld, f.aggOn ? f.aggWd : undefined, f.aggO];
  if (f.where === "doc" && ed.doc?.type === "file" && !ed.doc.totale && ed.doc.dirty) (ed.doc.aggPending ||= []).push(aggArgs);
  else try { await aggSet(...aggArgs); } catch (e) { edWarn = ["⏳ Non sono riuscito a salvare il segno «risposta dinamica»: " + (e?.message || e)]; }
  edForm = null;
  edErr = "";
}

async function edAction(act, ds, el) {
  if (edBusy) return;
  if (act !== "search") edSearchAll = null;
  const spec = ED_SPECS[ed.m];
  edBusy = true;
  try {
    switch (act) {
      case "agg-try": {
        edCollect();
        const fl = activeView.querySelector(".ed-form [data-agg-flag]"), wl = activeView.querySelector(".ed-form [data-agg-wdlink]");
        edForm.aggOn = fl?.checked; edForm.aggWd = wl?.value.trim() || ""; edForm.aggO = aggOptRead(wl?.closest(".agg-wdrow"));
        if (!edForm.aggWd) { edForm.aggTest = {error: "Incolla prima il link della ricerca."}; edRender(); break; }
        edForm.aggTest = {error: "Controllo in corso…"}; edRender();
        try { const v = await aggFetchFor(ed.m, edForm.aggWd, edForm.aggO, aggA(ed.m, edForm.data)); edForm.aggTest = v ? {value: v, same: aggSameFor(ed.m, v, aggA(ed.m, edForm.data))} : {error: "Non ho trovato la risposta: controlla il link."}; }
        catch (e) { edForm.aggTest = {error: e?.message === "bad" ? "Il link non funziona (pagina, sezione o ricerca sbagliata): controllalo." : "Il sito non risponde (manca internet?)"}; }
        if (edForm) edRender();
        break;
      }
      // Modulo: la risposta trovata va nei campi (si salva con «Salva»).
      case "agg-use": {
        const v = edForm?.aggTest?.value;
        if (!v) break;
        edCollect();
        if (ed.m === 11) aggTopPut(edForm.data, v, edForm.aggO); else edForm.data[AGG_ANS[ed.m][1]] = v;
        edForm.aggTest = {value: v, same: true};
        edMsg = "Risposta messa nel modulo: premi «Salva» per tenerla.";
        edRender();
        break;
      }
      case "agg-one": case "agg-link": case "agg-list": case "agg-wd": case "agg-ok": case "agg-del": case "agg-open": case "agg-set": case "agg-da": edErr = ""; edMsg = ""; edWarn = []; aggNote = null; await aggAction(act, ds); if (["agg-one", "agg-link", "agg-ok", "agg-set", "agg-da"].includes(act)) aggToCard(ds.id); break;
      case "tpl-down": edErr = ""; await edDownloadTemplate(ed.m); edRender(); break;
      case "backses": { if (!await edLeaveDoc() || !edReturn) break; const back = edReturn; edReturn = null; edForm = null; edModal = null; await back(); break; }
      case "area":
        if (!await edLeaveDoc()) break;
        edReturn = null; aggBack = false;
        area = ds.a || null; menuPick = null; step = -1; errorMessage = "";
        if (area === "write") { ed = {view: "home"}; edForm = null; edModal = null; edErr = ""; edMsg = ""; edWarn = []; }
        renderFull(area ? 1 : -1, true);
        if (area === "play") loadGames();
        break;
      case "noteclose": edErr = ""; edMsg = ""; edWarn = []; edRender(); break;
      case "home": if (await edLeaveDoc()) { aggBack = false; await edGo({view: "home"}); } break;
      case "game": edSel.clear(); await edGo({view: "game", m: Number(ds.m), tab: edTabList(Number(ds.m))[0][0], reload: true}); break;
      case "backgame": if (await edLeaveDoc()) await edGo({view: "game", m: ed.m, tab: ed.tab || "bozze", reload: true}); break;
      case "tab":
        if (!await edLeaveDoc()) break;
        if (ds.t === "bozze" && edCatGame(ed.m)) await edOpenDoc(await edReadBozza(edG.bozze[await edCatBozzaIdx()].path), "bozze");
        else if (ds.t === "tutte") { await edOpenDoc(await edReadDoc(ed.m, edTotalePath(ed.m), edCatGame(ed.m) ? "Categorie complete" : "Tutte le domande"), "tutte"); }
        else if (ed.view === "doc") await edGo({view: "game", m: ed.m, tab: ds.t, reload: true});
        else { ed.tab = ds.t; edMsg = ""; edErr = ""; edWarn = []; edRender(); }
        break;
      case "sel": { const on = el.matches("input") ? el.checked : ds.v === "1"; for (const id of (ds.ids || "").split(",").filter(Boolean)) { if (on) edSel.add(id); else edSel.delete(id); } edRender(); break; }
      case "selnone": edSel.clear(); edRender(); break;
      case "search": edMsg = ""; await edRunSearch(activeView.querySelector("#ed-search")?.value || ""); edRender(); activeView.querySelector("#ed-search")?.focus(); break;
      case "search-clear": edSearch = null; edRender(); break;
      case "search-open": {
        const act = ds.act, next = {...ds};
        delete next.ed; delete next.act;
        edSearch = null;
        if (act === "sfusa-edit") { edRender(); edBusy = false; await edAction(act, next); }
        else { edBusy = false; await edAction(act, next); }
        break;
      }
      case "pts-step": {
        // Scossa: + e − sui punti; sotto l'1 c'è il NO.
        const inp = activeView.querySelector(`.ed-form [data-f="${CSS.escape(ds.p)}"]`);
        if (!inp) break;
        const cur = edOne(inp.value).toUpperCase(), n = parseInt(cur, 10) || 0, d = Number(ds.d);
        inp.value = cur === "NO" ? (d > 0 ? "1" : "NO") : n + d < 1 ? "NO" : String(n + d);
        break;
      }
      case "reg-new": edModal = {kind: "name", title: "Nuova categoria", label: "Nome della categoria", purpose: "reg-new", ok: "Aggiungi"}; edRender(); activeView.querySelector("#ed-name")?.focus(); break;
      // Jeopardy: rinomina una categoria dell'elenco (dalle Domande sfuse; cambia anche nelle domande).
      case "reg-pick":
        edModal = {kind: "name", title: "Rinomina una categoria", label: "Nuovo nome", purpose: "reg-rename", pick: true, ri: 0, value: "", ok: "Rinomina"};
        edRender();
        break;
      case "reg-rename": {
        const i = Number(ds.i);
        edModal = {kind: "name", title: "Rinomina la categoria", label: "Nuovo nome", purpose: "reg-rename", ri: i, value: edG.reg[i], ok: "Rinomina"};
        edRender();
        activeView.querySelector("#ed-name")?.select();
        break;
      }
      case "reg-del": {
        const i = Number(ds.i), c = edG.reg[i], its = edG.sfuse.items.filter(s => edKey(s.data.cat) === edKey(c));
        if (c === undefined || !await fruConfirm(`Eliminare la categoria «${c}» dall'elenco?${its.length ? ` Le sue ${its.length} domande sfuse restano senza categoria.` : ""} Bozze e Jeopardy completi non cambiano.`)) break;
        for (const s of its) s.data.cat = "";
        if (its.length) await edSaveSfuse();
        edG.reg.splice(i, 1);
        await edSaveReg();
        edMsg = `Categoria «${c}» eliminata.`;
        edRender();
        break;
      }
      case "pk": { const on = el.matches("input") ? el.checked : ds.v === "1"; for (const id of (ds.ids || "").split(",").filter(Boolean)) { if (on) edModal.chosen.add(id); else edModal.chosen.delete(id); } edRender(); break; }
      case "view": edView[ds.k] = ds.k === "flat" || ds.k === "board" ? ds.v === "true" : ds.v; edRender(); break;
      case "emptyfirst": edView.emptyFirst = !edView.emptyFirst; edRender(); break;
      case "fold": if (edView.open.has(ds.k)) edView.open.delete(ds.k); else edView.open.add(ds.k); edRender(); break;

      case "sfusa-new": {
        const d = spec.blank();
        if (spec.kind === "secche" && ed.tab === "categorie") d.cat = "";
        await edOpenForm("sfuse", null, d);
        break;
      }
      case "sfusa-edit": { const i = edSfusaIdx(ds.id); if (i >= 0) await edOpenForm("sfuse", i, edG.sfuse.items[i].data); break; }
      case "sfusa-del": {
        const i = edSfusaIdx(ds.id), s = edG.sfuse.items[i];
        const where = spec.kind === "secche" ? "da tutte le domande" : "dalle sfuse";
        if (!s || !await fruConfirm(`Eliminare «${spec.sum(s.data) || "(vuota)"}» ${where}?${s.used.length ? " Resta comunque dove l'hai già messa." : ""}`)) break;
        edG.sfuse.items.splice(i, 1);
        edSel.delete(s.id);
        await edSaveSfuse();
        edRender();
        break;
      }
      case "tobozza": {
        const ids = ds.id ? [ds.id] : [...edSel];
        if (!ids.length) break;
        edModal = {kind: "tobozza", title: "Copia in una bozza", ids};
        edRender();
        break;
      }
      case "sfuse-clean": {
        const n = edG.sfuse.items.length;
        edG.sfuse.items = edG.sfuse.items.filter(x => !x.used?.includes("Tutte le domande"));
        await edSaveSfuse();
        edMsg = `Tolte ${n - edG.sfuse.items.length} sfuse: sono già in «Tutte le domande».`;
        edRender();
        break;
      }
      case "totutte": { const ids = ds.id ? [ds.id] : [...edSel]; if (ids.length) { await edToTutte(ids); edRender(); } break; }
      case "bozza-new": edModal = {kind: "name", title: "Nuova bozza", label: "Nome della bozza", purpose: "bozza"}; edRender(); activeView.querySelector("#ed-name")?.focus(); break;
      case "bozza-rename": {
        const b = ds.i !== undefined ? edG.bozze[Number(ds.i)] : edG.bozze.find(x => x.path === ed.doc.path);
        if (!b) break;
        edModal = {kind: "name", title: "Rinomina la bozza", label: "Nuovo nome", purpose: "bozza-rename", path: b.path, value: b.name, ok: "Rinomina"};
        edRender();
        activeView.querySelector("#ed-name")?.select();
        break;
      }
      case "open-bozza": await edOpenDoc(await edReadBozza(edG.bozze[Number(ds.i)].path), "bozze"); break;
      case "bozza-del": {
        const b = edG.bozze[Number(ds.i)];
        if (!b || !await fruConfirm(`Eliminare la bozza «${b.name}»? Le domande restano nelle sfuse.`)) break;
        const label = edBozzaLabel(b.name);
        for (const s of edG.sfuse.items) s.used = s.used.filter(u => u !== label);
        await edSaveSfuse();
        await edDelete(b.path);
        edG.bozze.splice(Number(ds.i), 1);
        edMsg = `Bozza «${b.name}» eliminata.`;
        edRender();
        break;
      }
      case "open-file": { const c = edG.completi[Number(ds.i)]; await edOpenDoc(await edReadDoc(ed.m, c.path, c.label), "completi"); break; }
      case "file-del": {
        const c = edG.completi[Number(ds.i)];
        if (!c || !await fruConfirm(`Eliminare definitivamente il quiz «${c.label}»? Non si può annullare.`)) break;
        await edDelete(c.path);
        edG.completi.splice(Number(ds.i), 1);
        edMsg = `Quiz «${c.label}» eliminato.`;
        edRender();
        break;
      }
      case "open-qfile": {
        const c = edG.files[Number(ds.i)];
        if (edCatGame(ed.m)) { const m = ed.m, doc = await edReadDoc(m, c.path, c.label); doc.partita = true; doc.source = await edReadDoc(m, edTotalePath(m)); await edGo({view: "doc", m, tab: "quiz", doc}); }
        else await edGo({view: "doc", m: ed.m, tab: "quiz", doc: await edReadDoc(ed.m, c.path, c.label)});
        break;
      }
      case "qfile-del": {
        const c = edG.files[Number(ds.i)];
        if (!c || !await fruConfirm(`Eliminare definitivamente «${c.label}»? Non si può annullare.${spec.kind === "secche" ? " Le domande restano in tutte le domande." : ""}`)) break;
        await edDelete(c.path);
        edG.files.splice(Number(ds.i), 1);
        if (spec.kind === "secche") await edUsedSecche();
        edMsg = `«${c.label}» eliminato.`;
        edRender();
        break;
      }
      case "sel-new": edModal = {kind: "name", title: false ? "Nuovo quiz" : "Nuovo gruppo", label: false ? "Nome del quiz" : "Nome del gruppo", purpose: "sel", ok: "Crea"}; edRender(); activeView.querySelector("#ed-name")?.focus(); break;

      case "item-new": {
        const d = spec.blank();
        if (spec.pool && ds.cat !== undefined) d.cat = ed.doc.cats[Number(ds.cat)] || "";
        if (ds.pts) d.points = ds.pts;
        if (ds.cell) d.cell = ds.cell;
        await edOpenForm("doc", null, d);
        break;
      }
      case "item-edit": { const i = edIdx(ds); if (i >= 0) await edOpenForm("doc", i, ed.doc.items[i].data); break; }
      case "item-move": {
        const i = Number(ds.i), j = i + Number(ds.d), items = ed.doc.items;
        if (j < 0 || j >= items.length) break;
        [items[i], items[j]] = [items[j], items[i]];
        await edDocChanged();
        break;
      }
      case "item-del": {
        const doc = ed.doc, i = edIdx(ds), it = doc.items[i];
        const note = doc.type === "bozza" && it?.from ? " Resta nelle sfuse." : spec.kind === "secche" ? " Resta nelle domande secche / categorie." : "";
        if (!it || !await fruConfirm(`Togliere «${spec.sum(it.data) || "(vuota)"}» da qui?${note}`)) break;
        doc.items.splice(i, 1);
        if (doc.type === "bozza" && it.from && !doc.items.some(x => x.from === it.from)) { edRemoveUsed(it.from, edBozzaLabel(doc.name)); await edSaveSfuse(); }
        await edDocChanged();
        break;
      }
      case "cat-new": edModal = {kind: "name", title: "Aggiungi una categoria", label: "Nome della categoria", purpose: "cat-new", ok: "Aggiungi"}; edRender(); activeView.querySelector("#ed-name, #ed-cat")?.focus(); break;
      case "cat-rename": {
        const ci = Number(ds.cat);
        edModal = {kind: "name", title: "Rinomina la categoria", label: "Nuovo nome", purpose: "cat-rename", ci, value: ed.doc.cats[ci], ok: "Rinomina"};
        edRender();
        activeView.querySelector("#ed-name")?.select();
        break;
      }
      case "cat-move": {
        const cats = ed.doc.cats, i = Number(ds.cat), j = i + Number(ds.d);
        if (j < 0 || j >= cats.length) break;
        [cats[i], cats[j]] = [cats[j], cats[i]];
        await edDocChanged();
        break;
      }
      case "cat-del": {
        const doc = ed.doc, ci = Number(ds.cat), c = doc.cats[ci];
        const its = doc.items.filter(it => edKey(it.data.cat) === edKey(c));
        if (!await fruConfirm(`Togliere la categoria «${c}»${its.length ? ` e le sue ${its.length} domande` : ""} da qui?${doc.type === "bozza" && its.some(it => it.from) ? " Le domande restano nelle sfuse." : ""}`)) break;
        doc.items = doc.items.filter(it => !its.includes(it));
        doc.cats.splice(ci, 1);
        if (doc.type === "bozza") {
          for (const it of its) if (it.from && !doc.items.some(x => x.from === it.from)) edRemoveUsed(it.from, edBozzaLabel(doc.name));
          await edSaveSfuse();
        }
        await edDocChanged();
        break;
      }
      case "pick": {
        let list;
        if (ds.src === "sfuse") list = edG.sfuse.items.map(s => ({id: s.id, data: s.data, used: [...s.used]}));
        else list = (await edReadDoc(ed.m, edTotalePath(ed.m))).items.map(it => ({id: it.id, data: it.data, used: []}));
        const here = new Set(ed.doc.items.map(it => edKey(spec.sum(it.data))));
        for (const x of list) if (here.has(edKey(spec.sum(x.data))) && !x.used.includes(ed.doc.name)) x.used.push("già qui");
        edModal = {kind: "pick", title: ds.src === "sfuse" ? (spec.kind === "secche" ? "Scegli le domande" : "Aggiungi dalle sfuse") : "Aggiungi da tutte le domande", src: ds.src, list, chosen: new Set(), cat: ""};
        edRender();
        break;
      }
      case "cats-pick": {
        const groups = edPoolGroups(edG.sfuse.items.map(s => ({id: s.id, data: s.data})), "Domande secche (senza categoria)");
        edModal = {kind: "cats", title: "Aggiungi categorie intere", groups};
        edRender();
        break;
      }
      case "partcat": {
        const doc = ed.doc, k = edKey(ds.k);
        if (el.checked) {
          if (!doc.items.some(it => edKey(it.data.cat) === k)) {
            const c = doc.source.cats.find(x => edKey(x) === k) || ds.k;
            doc.items.push(...doc.source.items.filter(it => edKey(it.data.cat) === k).map(it => ({id: edId(), data: edClone(it.data)})));
            if (!doc.cats.some(x => edKey(x) === k)) doc.cats.push(c);
          }
        } else {
          doc.items = doc.items.filter(it => edKey(it.data.cat) !== k);
          doc.cats = doc.cats.filter(x => edKey(x) !== k);
        }
        doc.dirty = true;
        edRender();
        break;
      }
      case "partall": {
        const doc = ed.doc;
        if (ds.v === "1") { doc.items = doc.source.items.map(it => ({id: edId(), data: edClone(it.data)})); doc.cats = [...doc.source.cats]; }
        else { doc.items = []; doc.cats = []; }
        doc.dirty = true;
        edRender();
        break;
      }
      case "prova": {
        const doc = ed.doc;
        const text = edDocText(spec, "", {...doc.header, title: doc.header.title || doc.name}, doc.items.map(it => it.data), doc.cats);
        edStartProva(ed.m, text, (doc.header.title || doc.name) + ".txt");
        break;
      }
      case "prova-one": case "prova-form": {
        let data;
        if (act === "prova-form") { edCollect(); data = edForm.data; }
        else if (ed.view === "doc") data = ed.doc.items[edIdx(ds)]?.data;
        else data = edG.sfuse.items[edSfusaIdx(ds.id)]?.data;
        if (data) edStartProva(ed.m, edDocText(spec, "", {}, [data]), "prova.txt");
        break;
      }
      case "doc-save": await edSaveDoc(); edRender(); break;
      case "cat-confirm": {
        const c = ed.doc.cats[Number(ds.cat)];
        if (c && await fruConfirm(`Confermare «${c}»? Va in «Categorie complete» ed esce dalla bozza.`)) await edConfirmCategorie(ed.doc, ed.doc.items.map(it => it.data), c);
        edRender();
        break;
      }
      case "bozza-confirm": edModal = {kind: "confirm", title: "Conferma la bozza «" + ed.doc.name + "»"}; edRender(); break;

      case "form-cancel": edForm = null; edErr = ""; edRender(); break;
      case "form-save": await edFormSave(); edRender(); break;
      case "row-add": {
        edCollect();
        const f = spec.fields.find(x => x.k === ds.k);
        (edForm.data[ds.k] = edForm.data[ds.k] || []).push(f.add ? f.add() : {});
        edRender();
        const rows = activeView.querySelectorAll(`.ed-form [data-f^="${CSS.escape(ds.k + ".")}"]`);
        rows[rows.length - 1]?.closest(".ed-row")?.querySelector("input[type=text], textarea")?.focus();
        break;
      }
      case "row-del": edCollect(); edForm.data[ds.k].splice(Number(ds.i), 1); edRender(); break;

      case "modal-cancel": edModal = null; edErr = ""; edRender(); break;
      case "modal-ok": await edModalOk(); break;
    }
  } catch (e) {
    edErr = e?.message || String(e);
    edRender();
  } finally {
    edBusy = false;
  }
}

// Dopo una modifica all'elenco: la bozza si salva subito, il file completo resta da salvare.
async function edDocChanged() {
  const doc = ed.doc;
  edEnsureCats(doc);
  if (doc.type === "bozza") await edSaveBozza(doc); else await edDirty(doc);
  edRender();
}

// «Tutte le domande» si salva da sola come le bozze; gli altri file aspettano «Salva».
async function edDirty(doc) {
  doc.dirty = true;
  if (doc.totale && doc === ed.doc) await edSaveDoc();
}

async function edModalOk() {
  const md = edModal, spec = edSpec(), name = activeView.querySelector("#ed-name")?.value ?? md.value ?? "";
  edErr = "";
  if (md.pick) md.ri = Number(activeView.querySelector("#ed-regpick")?.value || 0);
  if (md.kind === "name" && md.purpose === "bozza") {
    const doc = await edNewBozza(name);
    edModal = null;
    await edGo({view: "doc", m: ed.m, tab: "bozze", doc});
  } else if (md.kind === "name" && md.purpose === "bozza-rename") {
    await edRenameBozza(md.path, name);
    edModal = null;
    edRender();
  } else if (md.kind === "name" && md.purpose === "sel") {
    const file = edFileName(name), n = fileShow(file);
    if (!n) throw new Error("Scrivi il nome.");
    const dir = spec.kind === "secche" ? edBase(ed.m) : edBase(ed.m) + "/selezioni";
    const path = dir + "/" + file + ".txt";
    if (edG.files.some(c => c.path === path) || (spec.kind === "secche" && /^template$/i.test(file))) throw new Error("C'è già «" + n + "».");
    const doc = {type: "file", path, name: n, header: spec.header ? {title: n} : {}, comments: "", totale: false, items: [], dirty: true};
    if (spec.pool) { doc.cats = []; doc.partita = true; doc.source = await edReadDoc(ed.m, edTotalePath(ed.m)); }
    edModal = null;
    await edGo({view: "doc", m: ed.m, tab: "quiz", doc});
    edMsg = edCatGame(ed.m) ? "Spunta le categorie, poi salva." : spec.kind === "secche" ? "Aggiungi categorie intere o singole domande, poi salva." : "Aggiungi le domande da «Tutte le domande» o dalle sfuse, poi salva.";
    edRender();
  } else if (md.kind === "name" && (md.purpose === "reg-new" || md.purpose === "reg-rename")) {
    const c = edOne(name).replace(/[\[\]|]/g, "");
    if (!c || !edKey(c)) throw new Error("Scrivi il nome della categoria.");
    if (edIsBonanza(c)) throw new Error("«Bonanza» è una categoria speciale: c'è sempre nelle bozze, non va nell'elenco.");
    const clash = edG.reg.findIndex(x => edKey(x) === edKey(c));
    if (clash >= 0 && (md.purpose === "reg-new" || clash !== md.ri)) throw new Error("C'è già la categoria «" + edG.reg[clash] + "».");
    if (md.purpose === "reg-new") { edG.reg.push(c); edMsg = `Categoria «${c}» aggiunta.`; }
    else { const old = edG.reg[md.ri]; edG.reg[md.ri] = c; await edRegRename(old, c); edMsg = `«${old}» ora si chiama «${c}».`; }
    edG.reg.sort(edCatCmp);
    await edSaveReg();
    edModal = null;
    edRender();
  } else if (md.kind === "name" && (md.purpose === "cat-new" || md.purpose === "cat-rename")) {
    const doc = ed.doc, c = spec.catReg ? await edRegUse(edModalCat()) : edOne(name);
    if (!c) throw new Error("Scrivi il nome della categoria.");
    const clash = doc.cats.findIndex(x => edKey(x) === edKey(c));
    if (md.purpose === "cat-new") {
      if (clash >= 0) throw new Error("C'è già la categoria «" + doc.cats[clash] + "».");
      doc.cats.push(c);
    } else {
      if (clash >= 0 && clash !== md.ci) throw new Error("C'è già la categoria «" + doc.cats[clash] + "».");
      const old = doc.cats[md.ci];
      for (const it of doc.items) if (edKey(it.data.cat) === edKey(old)) it.data.cat = c;
      doc.cats[md.ci] = c;
    }
    edModal = null;
    await edDocChanged();
  } else if (md.kind === "tobozza") {
    const target = edCatGame(ed.m) ? String(await edCatBozzaIdx()) : activeView.querySelector('input[name="ed-bozza"]:checked')?.value;
    if (target === undefined) throw new Error("Scegli una bozza.");
    const cat = edModalCat();
    await edCopyToBozza(md.ids, target, name, edOne(cat) ? await edRegUse(cat) : "");
    edModal = null;
    edRender();
  } else if (md.kind === "confirm") {
    const group = activeView.querySelector("#ed-group")?.value || "";
    if (await edConfirmBozza(name, group)) {
      const msg = edMsg, warn = edWarn;
      edModal = null;
      if (edCatGame(ed.m)) await edOpenDoc(await edReadBozza(ed.doc.path), "bozze");
      else await edGo({view: "game", m: ed.m, tab: "completi", reload: true});
      edMsg = msg; edWarn = warn;
      edRender();
    }
  } else if (md.kind === "pick") {
    const doc = ed.doc, rawCat = edModalCat(), cat = edOne(rawCat) ? await edRegUse(rawCat) : "";
    const chosen = md.list.filter(x => md.chosen.has(x.id));
    const label = doc.type === "bozza" ? edBozzaLabel(doc.name) : doc.totale ? "Tutte le domande" : `Quiz «${doc.name}»`;
    for (const x of chosen) {
      const it = {id: edId(), from: null, data: edIntoCat(x.data, cat)};
      if (md.src === "sfuse" && spec.kind !== "secche") { it.from = x.id; edAddUsed(edG.sfuse.items.find(s => s.id === x.id), label); }
      else if (md.src === "totale") it.fromTotale = true;
      doc.items.push(it);
    }
    if (md.src === "sfuse" && spec.kind !== "secche" && chosen.length) await edSaveSfuse();
    edModal = null;
    edMsg = chosen.length ? `Aggiunte ${chosen.length}.` : "";
    await edDocChanged();
  } else if (md.kind === "cats") {
    const keys = [...activeView.querySelectorAll("[data-catpick]:checked")].map(i => i.dataset.catpick);
    const doc = ed.doc, have = new Set(doc.items.map(it => edKey(it.data.q)));
    let n = 0;
    for (const g of md.groups) if (keys.includes(g.key)) for (const x of g.items) {
      if (have.has(edKey(x.data.q))) continue;
      doc.items.push({id: edId(), from: null, data: edClone(x.data)});
      have.add(edKey(x.data.q));
      n++;
    }
    edModal = null;
    edMsg = n ? `Aggiunte ${n} domande.` : "Nessuna domanda nuova da aggiungere.";
    await edDocChanged();
  }
}

/* ---------- Eventi (delegati sul documento: questo file si carica prima della pagina) ---------- */
let edLastPick = null;   // l'ultima casella cliccata, per Maiusc+clic
document.addEventListener("click", event => {
  const b = event.target.closest("[data-ed]");
  if (!b || b.disabled) return;
  if (b.matches("input[type=checkbox]")) {
    // Maiusc+clic, come in Esplora risorse: spunta (o toglie) anche tutte quelle tra questa e quella cliccata prima.
    const one = b.matches(".ed-qcard .ed-pickbox"), kind = b.dataset.ed;
    if (one && event.shiftKey && edLastPick?.kind === kind) {
      const boxes = [...document.querySelectorAll(`.ed-qcard .ed-pickbox[data-ed="${kind}"]`)];
      const a = boxes.findIndex(x => x.dataset.ids === edLastPick.id), z = boxes.indexOf(b);
      if (a >= 0 && z >= 0) {
        edLastPick = {kind, id: b.dataset.ids};
        edAction(kind, {...b.dataset, ids: boxes.slice(Math.min(a, z), Math.max(a, z) + 1).map(x => x.dataset.ids).join(",")}, b);
        return;
      }
    }
    if (one) edLastPick = {kind, id: b.dataset.ids};
    edAction(kind, b.dataset, b);
    return;
  }
  event.preventDefault();
  edAction(b.dataset.ed, b.dataset, b);
});

// Quello che si scrive nelle finestre resta anche se la finestra si ridisegna (filtri, spunte).
document.addEventListener("input", event => {
  const t = event.target;
  if (typeof area === "undefined" || area !== "write" || !edModal || !t.closest?.(".ed-dialog")) return;
  if (t.id === "ed-name") edModal.value = t.value;
  if (t.id === "ed-cat" && t.value !== "__new__") edModal.cat = t.value;
  if (t.name === "ed-bozza") edModal.target = t.value;
});

document.addEventListener("change", async event => {
  const t = event.target;
  if (typeof area === "undefined" || area !== "write") return;
  // "➕ Nuova categoria…": compare la casella per scriverla.
  if (t.matches("[data-catsel]")) {
    const box = t.parentElement.querySelector("[data-catnew]");
    if (box) { box.hidden = t.value !== "__new__"; if (!box.hidden) box.focus(); }
    if (t.value === "__new__") return;
  }
  // Una sola risposta giusta (Domande secche).
  if (t.matches("[data-one]") && t.checked) activeView.querySelectorAll(`[data-one="${CSS.escape(t.dataset.one)}"]`).forEach(o => { if (o !== t) o.checked = false; });
  // Campi del quiz (titolo, vite, nomi di righe e colonne...): senza ridisegnare, per non perdere il punto in cui si scrive.
  const lgName = t.matches("[data-lgname]");
  if ((t.matches("[data-h]") || lgName) && ed.view === "doc") {
    if (lgName) {
      const list = edLgNames(ed.doc.header[t.dataset.lgname]);
      while (list.length <= Number(t.dataset.i)) list.push("");
      list[Number(t.dataset.i)] = edOne(t.value).replace(/\|/g, "/");
      ed.doc.header[t.dataset.lgname] = edLgNames(list.join(" | ")).join(" | ");
    } else ed.doc.header[t.dataset.h] = t.value;
    try {
      if (ed.doc.type === "bozza") await edSaveBozza(ed.doc);
      else if (ed.doc.totale) await edDirty(ed.doc);
      else { ed.doc.dirty = true; activeView.querySelector('[data-ed="doc-save"]')?.removeAttribute("disabled"); }
    } catch (e) { edErr = e?.message || String(e); edRender(); }
    return;
  }
  if (t.matches("[data-edimport]") && t.files?.[0]) {
    const file = t.files[0];
    t.value = "";
    try { edErr = ""; edMsg = ""; edWarn = []; await edImportFile(file); } catch (e) { edErr = e?.message || String(e); }
    edRender();
    return;
  }
  // Immagine caricata dal computer: va nella cartella del gioco e si sceglie subito.
  if (t.matches("[data-edupload]") && t.files?.[0] && edForm) {
    const file = t.files[0], name = edFileName(file.name).replace(/\s+/g, "_");
    try {
      edCollect();
      await edPost("/__write?path=" + encodeURIComponent(dataRoot() + "/" + t.dataset.folder + "/" + name), file);
      const [k, i, sk] = t.dataset.edupload.split(".");
      if (sk) edForm.data[k][Number(i)][sk] = name; else edForm.data[k] = name;
      await edLoadImages(edSpec());
      edMsg = "File caricato: " + name;
    } catch (e) { edErr = e?.message || String(e); }
    edRender();
    return;
  }
  if (t.matches("[data-edtpl]") && edForm && t.value !== "") {
    const tpl = edSpec().fields.flatMap(f => f.fields || [f]).find(f => f.templates)?.templates[Number(t.value)];
    const ta = activeView.querySelector(`.ed-form textarea[data-f="${CSS.escape(t.dataset.edtpl)}"]`);
    t.value = "";
    if (!tpl || !ta) return;
    const cur = ta.value.trim(), hasOpts = tpl.text.includes("\n• ");
    if (!cur) ta.value = tpl.text;
    else if (hasOpts && !cur.includes("\n•")) ta.value = cur + "\n• \n• \n• \n• ";
    else if (await fruConfirm("Sostituire il testo della domanda con il modello «" + tpl.label + "»?")) ta.value = tpl.text;
    ta.rows = Math.min(8, Math.max(2, ta.value.split("\n").length));
    ta.focus();
    const at = ta.value.indexOf("• ");
    const pos = cur && hasOpts ? ta.value.indexOf("• ", cur.length) + 2 : at >= 0 && !cur ? 0 : ta.value.length;
    ta.setSelectionRange(pos, pos === 0 ? ta.value.indexOf("\n") : pos);
    return;
  }
  // Jeopardy: scrivendo "Bonanza" come categoria compare il campo "Dalla categoria".
  if (t.matches('.ed-form [data-f="cat"]') && edForm && edSpec().bonanza) {
    const was = edIsBonanza(edForm.data.cat);
    edCollect();
    if (was !== edIsBonanza(edForm.data.cat)) edRender();
    return;
  }
  if (t.matches(".ed-form select[data-f]") && edForm) {
    // Anteprima della foto scelta.
    const f = edSpec().fields.find(x => x.k === t.dataset.f && x.type === "image");
    if (f) { edCollect(); edRender(); }
  }
});

document.addEventListener("keydown", event => {
  if (typeof area === "undefined" || area !== "write") return;
  if (event.key === "Escape" && (edForm || edModal)) { event.preventDefault(); edForm = null; edModal = null; edErr = ""; edRender(); return; }
  if (event.key === "Enter" && event.target.id === "ed-search") { event.preventDefault(); edAction("search", {}, event.target); return; }
  if (event.key === "Enter" && (event.target.id === "ed-name" || event.target.id === "ed-cat" || event.target.matches?.(".ed-dialog [data-catnew]")) && edModal) { event.preventDefault(); edAction("modal-ok", {}, event.target); }
});

/* ---------- Aspetto: logo e colore di fondo ----------
   Stanno in quiz/_aspetto/ (aspetto.json + logo.*): così arrivano anche su tablet e telefono con la sincronizzazione. */
const LOOK_DIR = "quiz/_aspetto", LOOK_FILE = LOOK_DIR + "/aspetto.json", LOOK_COLOR = "#61358b";
let fruLook = {}, lookDraft = null, lookFrame = 0;
const lookColor = l => /^#[0-9a-f]{6}$/i.test(l?.colore || "") ? l.colore.toLowerCase() : LOOK_COLOR;
const lookLogo = l => /^logo\.(png|jpe?g|webp|gif)$/i.test(l?.logo || "") ? LOOK_DIR + "/" + l.logo + "?v=" + (Number(l.v) || 0) : "frugamesLogo.png";
// Tinta (gradi) e saturazione di un colore #rrggbb.
function lookHs(hex) {
  const n = parseInt(hex.slice(1), 16);
  return lookHsl((n >> 16) & 255, (n >> 8) & 255, n & 255);
}
function lookHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
function lookRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map(v => Math.round((v + m) * 255));
}
/* Tutto il viola dell'app (sfondo, tessere, blocchi, finestre, bordi) passa alla tinta scelta:
   stessa luminanza di prima (il contrasto con le scritte non cambia), tinta e saturazione del colore scelto.
   Rossi, verdi, oro e azzurri restano come sono. */
const LOOK_BASE = lookHs(LOOK_COLOR);
// Luminanza relativa (come nel calcolo del contrasto WCAG): quanto un colore sembra chiaro all'occhio.
const lookLum = rgb => rgb.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
function lookShift(r, g, b, t) {
  const [h, s] = lookHsl(r, g, b);
  if (s < .08 || h < 250 || h > 305) return null;
  const nh = (t[0] + (h - LOOK_BASE[0]) + 360) % 360, ns = Math.min(1, s * (t[1] / LOOK_BASE[1]));
  // Stessa luminanza di prima (non solo la stessa "luminosità" HSL): un giallo o un verde altrimenti
  // diventerebbero molto più chiari del viola e le scritte bianche sopra non si leggerebbero.
  const want = lookLum([r, g, b]);
  let lo = 0, hi = 1;
  for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2; if (lookLum(lookRgb(nh, ns, mid)) < want) lo = mid; else hi = mid; }
  return lookRgb(nh, ns, (lo + hi) / 2);
}
const LOOK_HAS = /#[0-9a-f]{3,8}\b|rgba?\(/i;
function lookRecolorText(v, t) {
  return v.replace(/#([0-9a-f]{3,8})\b|rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)/gi, (m, hex, r, g, b, a) => {
    if (hex) {
      if (![3, 4, 6, 8].includes(hex.length)) return m;
      const full = hex.length <= 4 ? [...hex].map(c => c + c).join("") : hex;
      const x = lookShift(parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16), t);
      return x ? "#" + x.map(v => v.toString(16).padStart(2, "0")).join("") + full.slice(6) : m;
    }
    const x = lookShift(+r, +g, +b, t);
    return x ? (a !== undefined ? `rgba(${x.join(", ")}, ${a})` : `rgb(${x.join(", ")})`) : m;
  });
}
// I valori originali di ogni regola, per poter ricolorare più volte e tornare al viola.
const lookOrig = new WeakMap();
function lookRecolorDecl(st, t) {
  // Si lavora sul testo intero della regola: così si prendono anche i colori dentro regole con var().
  let orig = lookOrig.get(st);
  if (orig === undefined) {
    if (!t) return;
    orig = LOOK_HAS.test(st.cssText) ? st.cssText : null;
    lookOrig.set(st, orig);
  }
  if (orig !== null) st.cssText = t ? lookRecolorText(orig, t) : orig;
}
function lookRecolorRules(list, t) { for (const r of list) { if (r.style) lookRecolorDecl(r.style, t); if (r.cssRules) lookRecolorRules(r.cssRules, t); } }
let lookTint = null;
function lookRecolor(c) {
  lookTintLight(c);
  const t = c === LOOK_COLOR ? null : lookHs(c);
  if (!t && !lookTint) return;
  lookTint = t;
  for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch { continue; } lookRecolorRules(rules, t); }
  // Non <html>: lì stanno le variabili di lookTintLight, che si rifanno da sole.
  document.querySelectorAll("body [style]:not(.look-sw)").forEach(el => lookRecolorDecl(el.style, t));
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t ? lookRecolorText("#160e20", t) : "#160e20");
}
function lookApply(l = fruLook) {
  lookSetStile(l?.stile, l?.scuro);
  lookRecolor(lookColor(l));
  const logo = lookLogo(l), root = document.documentElement.style;
  root.setProperty("--logo-mask", `url("${logo}")`);
  document.querySelectorAll("img[data-fru-logo], img[src='frugamesLogo.png']").forEach(img => { img.dataset.fruLogo = "1"; if (img.getAttribute("src") !== logo) img.src = logo; });
}
// Ogni schermata nuova ha i suoi <img src="frugamesLogo.png"> e i suoi colori scritti nell'HTML (style="..."):
// si cambiano appena compaiono.
new MutationObserver(list => {
  const logo = lookLogo(fruLook) !== "frugamesLogo.png";
  if (!logo && !lookTint) return;
  for (const r of list) for (const n of r.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (lookTint) { if (n.hasAttribute("style") && !n.classList.contains("look-sw")) lookRecolorDecl(n.style, lookTint); n.querySelectorAll("[style]:not(.look-sw)").forEach(el => lookRecolorDecl(el.style, lookTint)); }
    if (logo) n.querySelectorAll?.("img[src='frugamesLogo.png']").forEach(img => { img.dataset.fruLogo = "1"; img.src = lookLogo(fruLook); });
  }
}).observe(document.documentElement, {childList: true, subtree: true});

async function lookLoad() {
  try {
    const res = await fetch(LOOK_FILE, {cache: "no-store"});
    fruLook = res.ok ? JSON.parse((await res.text()).replace(/^﻿/, "") || "{}") || {} : {};
  } catch { fruLook = {}; }
  lookApply();
}
addEventListener("DOMContentLoaded", () => { if (typeof SERVED !== "undefined" && SERVED) { lookLoad(); setTimeout(aggAuto, 4000); } });

function lookOpen() {
  document.querySelector(".look-dialog")?.remove();
  lookDraft = {colore: lookColor(fruLook), stile: lookStileOk(fruLook.stile), scuro: !!fruLook.scuro, logo: fruLook.logo || "", v: fruLook.v || 0, file: null};
  const o = document.createElement("div");
  o.className = "ed-overlay look-dialog";
  o.innerHTML = `<div class="ed-dialog" role="dialog" aria-modal="true" aria-labelledby="look-title">
      <h3 id="look-title">🎨 Stile e colori</h3>
      <p class="ed-help">Il colore (sfondo, tessere, blocchi, finestre: tutto ciò che ora è viola) e il logo valgono su tutti i dispositivi: arrivano su tablet e telefono con «☁️ Sincronizza con GitHub».</p>
      <div class="ed-field"><span class="ed-lab">Stile</span>
        <div class="look-hs"><button type="button" class="plain-button look-hs-btn look-hs-l" data-look="hs" data-d="-1" aria-label="Stili precedenti">‹</button>
          <span class="ed-seg look-stile" role="group" aria-label="Stile">${LOOK_STILI.map(([v, t]) => `<button type="button" data-look="stile" data-s="${v}" class="${lookDraft.stile === v ? "is-on" : ""}">${t}</button>`).join("")}</span>
          <button type="button" class="plain-button look-hs-btn look-hs-r" data-look="hs" data-d="1" aria-label="Altri stili">›</button></div>
        <span class="ed-seg look-modo" role="group" aria-label="Chiaro o scuro" ${LOOK_CHIARI.includes(lookDraft.stile) ? "" : "hidden"}>${[[false, "☀️ Chiaro"], [true, "🌙 Scuro"]].map(([v, t]) => `<button type="button" data-look="scuro" data-v="${v ? 1 : ""}" class="${lookDraft.scuro === v ? "is-on" : ""}">${t}</button>`).join("")}</span></div>
      <div class="ed-field look-color"><span class="ed-lab">Colore dell'app</span>
        <div class="look-swatches">${LOOK_SWATCHES.map(([c, n]) => `<button type="button" class="look-sw" data-look="sw" data-c="${c}" style="background:${c}" title="${n}" aria-label="${n}"></button>`).join("")}
          <label class="look-custom" title="Un altro colore">Altro… <input type="color" data-look-color value="${lookDraft.colore}"></label></div>
        <p class="ed-help">Conta la tinta del colore: chiaro o scuro, ogni parte dell'app tiene la sua luminosità e le scritte restano leggibili.</p><p class="look-same ed-help"></p></div>
      <div class="look-logo"><img data-look-preview src="${edEsc(lookLogo(fruLook))}" alt="Logo">
        <label class="plain-button ed-upload">🖼️ Cambia logo…<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-look-file hidden></label></div>
      <p class="ed-help">Meglio un'immagine PNG con lo sfondo trasparente, più o meno quadrata.</p>
      <p class="look-err" role="alert"></p>
      <div class="ed-dialog-actions">
        <button class="plain-button" type="button" data-look="reset">↺ Torna all'originale</button>
        <span class="ed-spacer"></span>
        <button class="plain-button" type="button" data-look="close">Annulla</button>
        <button class="plain-button confirm" type="button" data-look="save">💾 Salva</button>
      </div>
    </div>`;
  document.body.append(o);
  lookSameNote(lookDraft.colore);
  lookHsWatch(o);
}
// Riga degli stili che scorre di lato: ‹ › solo se c'è altro da quella parte; la rotella del mouse scorre di lato.
function lookHsUpdate(w) {
  const r = w.querySelector(".look-stile"), x = Math.round(r.scrollLeft);
  w.classList.toggle("can-l", x > 1); w.classList.toggle("can-r", x + r.clientWidth < r.scrollWidth - 1);
}
const lookHsRO = new ResizeObserver(es => es.forEach(x => lookHsUpdate(x.target)));
function lookHsWatch(o) {
  const w = o.querySelector(".look-hs"), r = w.querySelector(".look-stile");
  lookHsRO.observe(w); lookHsUpdate(w);
  r.addEventListener("scroll", () => lookHsUpdate(w));
  r.addEventListener("wheel", e => { if (r.scrollWidth <= r.clientWidth || !e.deltaY) return; e.preventDefault(); r.scrollLeft += e.deltaY; }, {passive: false});
  // Lo stile scelto si vede subito, anche se è in fondo alla riga.
  r.querySelector(".is-on")?.scrollIntoView({block: "nearest", inline: "nearest"});
}
// Colori pronti (la tinta è quella che conta).
const LOOK_SWATCHES = [["#61358b", "Viola (originale)"], ["#2a5fb0", "Blu"], ["#1f8fa8", "Azzurro"], ["#1f8a55", "Verde"], ["#a8323a", "Rosso"], ["#b8611f", "Arancione"], ["#a8327a", "Rosa"], ["#5a5f6b", "Grigio"]];
// Avvisa se il colore scelto dà comunque il viola di sempre (stessa tinta, es. un lilla chiaro).
function lookSameNote(c) {
  const p = document.querySelector(".look-same"); if (!p) return;
  const [h, s] = lookHs(c), d = Math.abs(((h - LOOK_BASE[0]) + 540) % 360 - 180);
  p.textContent = c !== LOOK_COLOR && s >= .08 && d < 12 ? "⚠ Questo colore ha la stessa tinta del viola di Frugames: l'app resterà viola." : "";
  document.querySelectorAll(".look-sw").forEach(b => b.classList.toggle("is-on", b.dataset.c === c));
}
function lookClose() { document.querySelector(".look-dialog")?.remove(); lookDraft = null; lookApply(); }

document.addEventListener("click", async event => {
  const b = event.target.closest("[data-look]"), dlg = document.querySelector(".look-dialog");
  if (dlg && event.target === dlg) { lookClose(); return; }
  if (!b) return;
  const err = t => { const p = document.querySelector(".look-err"); if (p) p.textContent = t; };
  if (b.dataset.look === "open") {
    if (typeof SERVED === "undefined" || !SERVED) { fruAlert("Per cambiare l'aspetto apri Frugames con Avvia Frugames.bat."); return; }
    lookOpen(); return;
  }
  if (!lookDraft) return;
  if (b.dataset.look === "close") lookClose();
  else if (b.dataset.look === "hs") { const r = b.parentElement.querySelector(".look-stile"); r.scrollBy({left: +b.dataset.d * r.clientWidth * .7, behavior: "smooth"}); }
  else if (b.dataset.look === "stile") {
    lookDraft.stile = b.dataset.s;
    dlg.querySelectorAll("[data-look=stile]").forEach(x => x.classList.toggle("is-on", x === b));
    lookSetStile(lookDraft.stile, lookDraft.scuro); lookTintLight(lookDraft.colore);
    const modo = dlg.querySelector(".look-modo"); if (modo) modo.hidden = !LOOK_CHIARI.includes(lookDraft.stile);
  }
  else if (b.dataset.look === "scuro") {
    lookDraft.scuro = !!b.dataset.v;
    dlg.querySelectorAll("[data-look=scuro]").forEach(x => x.classList.toggle("is-on", x === b));
    lookSetStile(lookDraft.stile, lookDraft.scuro); lookTintLight(lookDraft.colore);
  }
  else if (b.dataset.look === "sw") {
    lookDraft.colore = b.dataset.c;
    dlg.querySelector("[data-look-color]").value = b.dataset.c;
    lookRecolor(b.dataset.c); lookSameNote(b.dataset.c);
  }
  else if (b.dataset.look === "reset") {
    lookDraft = {colore: LOOK_COLOR, stile: "classico", scuro: false, logo: "", v: 0, file: null};
    dlg.querySelectorAll("[data-look=stile]").forEach(x => x.classList.toggle("is-on", x.dataset.s === "classico"));
    dlg.querySelectorAll("[data-look=scuro]").forEach(x => x.classList.toggle("is-on", !x.dataset.v));
    const modo = dlg.querySelector(".look-modo"); if (modo) modo.hidden = true;
    dlg.querySelector("[data-look-color]").value = LOOK_COLOR;
    lookSameNote(LOOK_COLOR);
    dlg.querySelector("[data-look-preview]").src = "frugamesLogo.png";
    lookApply(lookDraft);
  } else if (b.dataset.look === "save") {
    b.disabled = true;
    try {
      const next = {colore: lookDraft.colore, stile: lookDraft.stile, scuro: lookDraft.scuro, logo: lookDraft.logo, v: lookDraft.v};
      if (lookDraft.file) {
        const ext = lookDraft.file.name.split(".").pop().toLowerCase().replace("jpeg", "jpg");
        next.logo = "logo." + ext; next.v = Date.now();
        await edPost("/__write?path=" + encodeURIComponent(LOOK_DIR + "/" + next.logo), lookDraft.file);
      }
      await edWrite(LOOK_FILE, JSON.stringify(next, null, 1));
      fruLook = next; lookDraft = null;
      document.querySelector(".look-dialog")?.remove();
      lookApply();
    } catch (e) { err(e?.message || String(e)); b.disabled = false; }
  }
});
document.addEventListener("input", event => {
  if (!lookDraft || !event.target.matches("[data-look-color]")) return;
  lookDraft.colore = event.target.value.toLowerCase();
  // Ricolorare tutto costa: al massimo una volta per fotogramma mentre si trascina.
  if (lookFrame) return;
  lookFrame = requestAnimationFrame(() => { lookFrame = 0; if (lookDraft) { lookRecolor(lookColor(lookDraft)); lookSameNote(lookColor(lookDraft)); } });
});
document.addEventListener("change", event => {
  const t = event.target;
  if (!lookDraft || !t.matches("[data-look-file]") || !t.files?.[0]) return;
  const f = t.files[0], p = document.querySelector(".look-err");
  if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type) || f.size > 3e6) { if (p) p.textContent = "Scegli un'immagine PNG, JPG, WEBP o GIF fino a 3 MB."; return; }
  if (p) p.textContent = "";
  lookDraft.file = f;
  const prev = document.querySelector("[data-look-preview]");
  if (prev) { URL.revokeObjectURL(prev.dataset.blob || ""); prev.dataset.blob = prev.src = URL.createObjectURL(f); }
});

/* ---------- Stile ---------- */
document.head.insertAdjacentHTML("beforeend", `<style>
  .ed-search { display: flex; gap: 8px; margin: 4px 0 12px; flex-wrap: wrap; }
  .ed-search input { flex: 1; min-width: 220px; }
  .ed-search-btns { display: contents; }
  .look-modo { margin-top: 8px; align-self: flex-start; }
  .look-hs { align-self: flex-start; }
  .look-hs { position: relative; display: flex; max-width: 100%; }
  .look-stile { display: flex; max-width: 100%; overflow-x: auto; scrollbar-width: none; }
  .look-stile button { flex: none; white-space: nowrap; }
  .look-hs-btn { position: absolute; top: 50%; translate: 0 -50%; z-index: 1; display: none; min-width: 44px; min-height: 40px; padding: 0 !important; font-size: 1.3rem; line-height: 1; }
  .look-hs-l { left: 0; } .look-hs-r { right: 0; }
  .look-hs.can-l .look-hs-l, .look-hs.can-r .look-hs-r { display: block; }
  .look-modo[hidden] { display: none; }
  .fru-news-btn { background: none; border: 0; padding: 0; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; position: relative; }
  .fru-news-btn::after { content: ""; position: absolute; inset: -13px -4px; } /* zona da toccare di ~44 px */
  .fru-news-text { max-height: min(60vh, 560px); overflow: auto; white-space: pre-wrap; font: inherit; font-size: .95rem; line-height: 1.45; margin: 0; padding: 12px; border-radius: 10px; background: #00000033; }
  .ed-where { background: #f6c61b26; border-color: #f6c61b88; }
  .ed-catpick { display: flex; flex-direction: column; gap: 6px; }
  .ed-catpick select { min-width: 200px; }
  .ed-stepper { display: flex; align-items: stretch; gap: 4px; }
  .ed-stepper .plain-button { min-width: 34px; padding: 0 8px; font-size: 1.1rem; font-weight: 900; }
  .ed-field:has(> .ed-stepper) { flex: none; width: auto; min-width: 150px; }
  .ed-stepper input.g3-input { flex: none; width: 62px; min-width: 62px; padding: 8px 4px; text-align: center; }
  .landing-choices { display: grid; grid-template-columns: repeat(2, minmax(0, 300px)); gap: 22px; justify-content: center; width: 100%; }
  .landing-tile { min-height: 210px; align-items: center; text-align: center; }
  .landing-icon { font-size: 3rem; line-height: 1; }
  @media (max-width: 900px) { .landing-choices { grid-template-columns: 1fr; } }
  .view.ed { gap: 12px; display: flex; flex-direction: column; }
  /* Alta quanto la finestra: scorre il pannello (e le finestre restano al centro dello schermo). */
  .app:has(.view.ed:not(.is-leaving)) { width: calc(100% - 40px); padding: 16px 0; height: 100dvh; min-height: 0; }
  .viewport:has(.view.ed), .view.ed { height: 100%; min-height: 0; }
  .ed-panel { flex: 1; min-height: 0; flex-direction: column !important; align-items: stretch !important; justify-content: flex-start !important; gap: 12px !important; padding: 18px clamp(14px, 3vw, 32px) !important; overflow: auto; }
  .ed-title { margin: 0; font-size: clamp(1.4rem, 3vw, 2.2rem); }
  .ed-help { margin: 0; color: var(--muted); font-size: .95rem; }
  /* Tessere grandi come quelle di «Gioca»: stesse classi (tiles--many) e larghe al massimo come il menù. */
  /* Larghe come il menù: possono allargarsi nel margine del pannello (lasciando 4px), come la griglia di «Gioca». */
  .ed-tiles { --ed-w: min(calc(100% + 2 * clamp(14px, 3vw, 32px) - 8px), 1150px, 100vw - 48px); width: var(--ed-w); margin-inline: calc((100% - var(--ed-w)) / 2); }
  /* Alte come quelle di «Gioca»: sotto la descrizione dell'editor c'è, invisibile, quella del menù, che occupa lo stesso spazio. */
  .ed-tile-desc { display: grid; }
  .ed-tile-desc > span { grid-area: 1 / 1; }
  .ed-tile-ghost { visibility: hidden; }
  @media (min-width: 1400px) { .ed-tiles { --ed-w: min(calc(100% + 2 * clamp(14px, 3vw, 32px) - 8px), max(1640px, 85.4vw), 100vw - 80px); } }
  .ed-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .ed-tab { font: inherit; font-weight: 800; padding: 9px 16px; border-radius: 12px; border: 2px solid #a680c4; background: #ffffff10; color: #fff; cursor: pointer; }
  .ed-tab small { opacity: .7; margin-left: 4px; }
  .ed-tab.is-on { background: #f6c61b; border-color: #ffe27a; color: #2a1a05; }
  .ed-toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .ed-spacer { flex: 1; }
  .ed-small { font-size: .85rem; padding: 5px 10px; }
  .ed-viewbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  .ed-seg { display: inline-flex; border: 2px solid #a680c4; border-radius: 11px; overflow: hidden; }
  .ed-seg button { font: inherit; font-size: .85rem; font-weight: 800; padding: 6px 12px; border: 0; background: #ffffff0d; color: #fff; cursor: pointer; }
  .ed-seg button + button { border-left: 1px solid #a680c466; }
  .ed-seg button.is-on { background: #a680c4; color: #1e1029; }
  .ed-cards { display: flex; flex-direction: column; gap: 8px; }
  .ed-card { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 14px; border-radius: 12px; background: #ffffff0d; border: 1px solid #ffffff22; }
  .ed-qcard { padding: 8px 12px; }
  .ed-num { flex: none; min-width: 1.8em; font-weight: 900; color: #d6b4f5; text-align: center; }
  .ed-pts { flex: none; min-width: 3.2em; padding: 3px 8px; border-radius: 8px; background: #f6c61b; color: #2a1a05; font-weight: 900; text-align: center; }
  .ed-pts.is-empty { background: #ffffff1a; color: var(--muted); }
  .ed-card-text { flex: 1; min-width: 200px; display: flex; flex-direction: column; gap: 2px; }
  .ed-card-text strong { overflow-wrap: anywhere; }
  .ed-card-text small { color: var(--muted); overflow-wrap: anywhere; }
  .ed-catlabel { flex: none; max-width: 30%; padding: 3px 10px; border-radius: 999px; border: 1px solid #d6b4f5; color: #f0dcff; font-size: .85rem; font-weight: 800; text-align: right; }
  .ed-card-actions { display: flex; gap: 6px; flex-wrap: wrap; }
  .ed-del { color: #ff8f84; }
  .ed-used { flex-basis: 100%; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; font-size: .8rem; color: var(--muted); padding-left: 2.6em; }
  .ed-used span { background: #1f9d5533; border: 1px solid #8ff0b7; color: #c9f7dc; border-radius: 999px; padding: 1px 8px; }
  .ed-pickbox { width: 20px; height: 20px; flex: none; }
  .ed-group { margin: 6px 0 0; color: #d6b4f5; }
  .ed-catbox { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 14px; background: #0000001f; border: 1px solid #ffffff1a; }
  .ed-cathead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .ed-cathead small { color: var(--muted); }
  .ed-catname { font: inherit; font-size: 1.1rem; font-weight: 900; color: #fff; background: none; border: 0; padding: 2px 0; cursor: pointer; text-align: left; }
  .ed-count { padding: 2px 9px; border-radius: 999px; font-weight: 900; font-size: .85rem; background: #ffffff1a; }
  .ed-count.is-ok { background: #1f9d55; }
  .ed-count.is-over { background: #c97a10; }
  .ed-empty { padding: 26px; text-align: center; color: var(--muted); border: 2px dashed #ffffff22; border-radius: 14px; }
  .ed-empty--small { padding: 10px; }
  .ed-note { padding: 10px 14px; border-radius: 12px; font-weight: 700; display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
  .ed-note button { background: none; border: 0; color: inherit; font: inherit; cursor: pointer; }
  .ed-note.is-error { background: #5c2323; border: 1px solid #ff8f84; }
  .ed-note.is-warn { background: #5c4a14; border: 1px solid #f6c61b; }
  .ed-note.is-ok { background: #1f4d33; border: 1px solid #8ff0b7; }
  .ed-dirty { font-size: .55em; color: #f6c61b; vertical-align: middle; }
  .ed-header { display: flex; gap: 12px; flex-wrap: wrap; }
  /* justify-content: flex-end: nella stessa riga le caselle restano allineate anche se un'etichetta va a capo. */
  .ed-field { display: flex; flex-direction: column; justify-content: flex-end; gap: 4px; flex: 1 1 180px; min-width: 0; }
  .ed-field.ed-wide { flex: 3 1 280px; }
  .ed-field.ed-narrow { flex: 0 1 120px; }
  .ed-field .g3-input { font-size: 1rem; padding: 8px 10px; }
  .ed-field textarea.g3-input { resize: vertical; font-family: inherit; }
  .ed-lab-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .ed-tpl { font: inherit; font-size: .8rem; padding: 2px 6px; border-radius: 8px; border: 1px solid #a680c4; background: #2a1a3a; color: #fff; cursor: pointer; }
  .ed-lab { font-size: .75rem; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
  .ed-check { display: flex; flex-direction: row; align-items: center; gap: 6px; flex: 0 0 auto; font-weight: 700; }
  .ed-check input:not(.g3-input) { width: 20px; height: 20px; flex: none; }
  .ed-check .ed-inline { flex: 1; min-width: 160px; }
  .ed-check small { color: var(--muted); }
  /* Risposte dinamiche (⏳) */
  .agg-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .agg-bar small { color: var(--muted); }
  .agg-card.is-new { border-color: #8ff0b7; }
  .agg-found { margin-top: 4px; padding: 8px 12px; border-radius: 10px; background: #1f9d5526; border: 1px solid #8ff0b7; }
  .agg-found small { color: var(--muted); }
  .agg-home { display: flex; justify-content: center; flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
  .agg-card { align-items: flex-start; }
  .agg-card.is-due { border-color: #f6c61b; }
  .agg-card .ed-card-text { gap: 4px; }
  .agg-due { color: #f6c61b; font-weight: 800; }
  .agg-wd { color: var(--muted); }
  .agg-wd.is-same { color: #8ff0b7; }
  .plain-button.is-on[data-ed="agg-da"] { border-color: #8ff0b7; color: #8ff0b7; }
  .agg-note { display: block; font-weight: 700; color: #8ff0b7; }
  .agg-note.is-bad { color: #ffb4a9; }
  .agg-wd.is-diff { color: #ffd166; }
  .agg-new { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
  .agg-new .ed-inline { flex: 1; min-width: 160px; max-width: 360px; }
  .agg-flag { margin-top: 4px; }
  .agg-wdrow { display: flex; flex-direction: column; gap: 4px; margin-left: 26px; }
  .agg-flag:not(:has(input:checked)) + .agg-wdrow { display: none; }
  .agg-help { color: var(--muted); }
  .agg-optbox summary, .agg-auto summary { cursor: pointer; color: var(--muted); font-size: .9em; }
  .agg-opts { display: flex; flex-direction: column; gap: 6px; margin: 6px 0 4px; }
  .agg-opts label:not(.ed-check), .agg-autorow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .agg-opts .ed-inline, .agg-autorow .ed-inline { flex: 1; min-width: 160px; max-width: 360px; }
  .agg-auto { display: flex; flex-direction: column; gap: 6px; }
  .agg-auto[open] { padding: 8px 12px; border-radius: 10px; border: 1px solid #ffffff22; }
  .agg-autorow { margin-top: 6px; }
  .agg-autorow .ed-inline { max-width: 480px; }
  .agg-auto-done { margin-top: 4px; padding: 6px 10px; border-radius: 10px; background: #3d6bff26; border: 1px solid #8fb0ff; }
  .agg-link summary { cursor: pointer; color: var(--muted); font-size: .9em; margin-top: 4px; }
  .agg-link[open] summary { margin-bottom: 4px; }
  .agg-search { width: 100%; max-width: 520px; }
  .agg-view { display: flex; gap: 8px 16px; flex-wrap: wrap; }
  .agg-view label { display: flex; align-items: center; gap: 8px; }
  .agg-view .ed-inline { min-width: 0; max-width: 320px; }
  .agg-card[hidden], .agg-none[hidden] { display: none; }
  .ed-list { display: flex; flex-direction: column; gap: 6px; flex: 1 1 100%; min-width: 0; }
  .ed-row .ed-field.ed-wide { flex: 3 1 160px; }
  .ed-row .ed-field:has(textarea) { flex: 6 1 280px; }
  .ed-row .ed-check { padding-bottom: 10px; }
  .ed-row { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; padding: 6px 8px; border-radius: 10px; background: #ffffff08; }
  .ed-rownum { flex: none; min-width: 1.8em; font-weight: 900; color: #d6b4f5; padding-bottom: 10px; }
  .ed-x { flex: none; width: 34px; height: 38px; border-radius: 8px; border: 1px solid #ff8f8466; background: none; color: #ff8f84; cursor: pointer; font: inherit; }
  .ed-x:disabled { opacity: .3; cursor: default; }
  .ed-field.ed-legend { flex: 1 1 100%; padding: 8px 12px; border-radius: 12px; border: 1px solid #a680c4; background: #ffffff0a; }
  .ed-legend summary { cursor: pointer; font-weight: 800; }
  .ed-legend-body p, .ed-legend-body ul { margin: 8px 0 0; }
  .ed-legend-body code { background: #0004; padding: 1px 6px; border-radius: 6px; }
  .ed-image-row { display: flex; gap: 8px; flex-wrap: wrap; }
  .ed-image-row select { flex: 1; min-width: 160px; }
  .ed-upload { cursor: pointer; }
  .ed-preview { max-width: 220px; max-height: 160px; border-radius: 10px; object-fit: contain; background: #0003; align-self: flex-start; }
  .ed-board-wrap { flex: none; overflow-x: auto; padding-bottom: 6px; }
  .ed-board { display: grid; gap: 8px; min-width: min-content; }
  .ed-bhead { font: inherit; font-weight: 900; font-size: 1rem; color: #fff; padding: 10px 8px; border-radius: 12px; border: 2px solid #a680c4; background: #61358b; cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; text-align: center; overflow-wrap: anywhere; }
  .ed-bhead small { font-size: .75rem; opacity: .85; }
  .ed-bhead.is-ok { border-color: #8ff0b7; }
  .ed-bhead.is-over { border-color: #f6c61b; }
  .ed-bhead.is-add, .ed-bcell.is-add { background: none; border: 2px dashed #a680c488; color: #d6b4f5; }
  .ed-bcell { font: inherit; color: #fff; min-height: 92px; padding: 8px; border-radius: 12px; border: 2px solid #ffffff22; background: #ffffff10; cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; text-align: center; overflow-wrap: anywhere; }
  .ed-bcell b { font-size: 1.4rem; color: #f6c61b; }
  .ed-bcell span { font-size: .8rem; line-height: 1.25; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .ed-bcell em { font-size: .7rem; font-style: normal; padding: 1px 8px; border-radius: 999px; border: 1px solid #d6b4f5; }
  .ed-bcell:hover, .ed-bhead:hover { border-color: #fff; }
  .ed-lgcell b { font-size: .85rem; color: #d6b4f5; }
  .ed-lgcell span { font-size: 1rem; font-weight: 800; }
  .ed-lgcell.is-start { border-color: #f6c61b; }
  .ed-lgcell em { border: 0; padding: 0; font-size: .72rem; opacity: .75; line-height: 1.2; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .ed-lghead { display: flex; flex-direction: column; align-items: stretch; justify-content: center; gap: 4px; text-align: center; color: #c9a7e6; font-weight: 900; }
  .ed-lghead .g3-input { font-size: .8rem; padding: 4px 6px; text-align: center; }
  .look-logo { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .look-logo img { width: 96px; height: 96px; object-fit: contain; border-radius: 12px; background: #0003; }
  .look-swatches { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .look-sw { width: 44px; height: 44px; border-radius: 50%; border: 3px solid #ffffff33; cursor: pointer; }
  .look-sw.is-on { border-color: #fff; box-shadow: 0 0 0 3px #ffffff55; }
  .look-custom { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; cursor: pointer; }
  .look-color input { width: 56px; height: 44px; padding: 2px; border: 0; background: none; cursor: pointer; }
  .look-same { color: #ffd166; min-height: 0; }
  .look-err { color: #ffb4ab; margin: 0; min-height: 1em; }
  .ed-overlay { position: fixed; inset: 0; z-index: 50; background: #0a0612cc; display: flex; align-items: center; justify-content: center; padding: 16px; }
  .ed-dialog { width: min(100%, 560px); max-height: 92dvh; overflow: auto; display: flex; flex-direction: column; gap: 12px; padding: 20px; border-radius: 18px; background: #2a1a3a; border: 2px solid #a680c4; box-shadow: 0 20px 60px #0008; }
  .ed-dialog--wide { width: min(100%, 900px); }
  dialog.fru-ask { padding: 0; border: 0; background: none; color: inherit; max-width: calc(100% - 32px); max-height: none; overflow: visible; overscroll-behavior: contain; }
  dialog.fru-ask::backdrop { background: #0a0612cc; overflow: hidden; overscroll-behavior: contain; }
  .fru-ask .ed-dialog { width: min(100vw - 32px, 520px); margin: 0; gap: 16px; padding: 24px 26px 22px; text-align: center; }
  .fru-ask-icon { font-size: 2.6rem; line-height: 1; }
  .fru-ask-text { white-space: pre-line; font-size: 1.2rem; line-height: 1.45; }
  .fru-ask .ed-dialog-actions { justify-content: center; margin-top: 4px; }
  .fru-ask .ed-dialog-actions button { min-width: 8em; }
  @media (prefers-reduced-motion: no-preference) { dialog.fru-ask[open] { animation: fru-ask-in .18s ease-out; } }
  @keyframes fru-ask-in { from { opacity: 0; transform: scale(.94); } }
  .ed-dialog h3 { margin: 0; }
  .ed-dialog > .ed-field, .ed-dialog > .ed-check { flex: none; }
  .ed-dialog p { margin: 0; }
  .ed-form { width: min(100%, 980px); }
  .ed-form-body { display: flex; flex-wrap: wrap; gap: 12px; overflow: auto; padding: 2px; }
  .ed-dialog-actions { display: flex; justify-content: flex-end; gap: 10px; }
  .ed-choices { display: flex; flex-direction: column; gap: 8px; }
  .ed-inline { font-size: 1rem; padding: 6px 10px; }
  .ed-picklist { display: flex; flex-direction: column; gap: 8px; max-height: 55vh; overflow: auto; padding-right: 4px; }
  .ed-partlist { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; }
  .ed-pickrow { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border-radius: 10px; background: #ffffff0d; cursor: pointer; }
  .ed-pickrow input { width: 20px; height: 20px; flex: none; margin-top: 2px; }
  .ed-pickrow span { display: flex; flex-direction: column; gap: 2px; }
  .ed-pickrow small { color: var(--muted); }
</style>`);

/* ---------- Stile "Material" (scelto in 🎨 Aspetto) ----------
   Superfici piatte e tinte, angoli molto arrotondati, pulsanti a pillola, niente bagliori né sfumature.
   Tutte le regole stanno sotto html[data-stile="material"]: senza, resta lo stile classico.
   I colori sono toni di viola: il colore scelto in Aspetto li ricolora come il resto. */
document.head.insertAdjacentHTML("beforeend", `<style id="fru-material">
  html[data-stile="material"] {
    --bg: #141218; --text: #e6e0e9; --muted: #cac4d0; --line: #49454f; --accent: #d0bcff; --shadow: none;
    --m1: #1d1b20; --m2: #211f26; --m3: #2b2930; --m4: #36343b;
    --mp: #d0bcff; --mon: #381e72; --msec: #4a4458; --monsec: #e8def8; --mout: #938f99; --moutv: #49454f;
    font-family: Roboto, "Segoe UI", system-ui, sans-serif;
  }
  html[data-stile="material"] body { background: var(--bg); }
  html[data-stile="material"] .eyebrow { color: var(--mp); letter-spacing: .1em; }
  html[data-stile="material"] .game-logo, html[data-stile="material"] .launch-logo { filter: none; }

  /* Superfici */
  html[data-stile="material"] .tile { background: var(--m2); border: 0; border-radius: 24px; box-shadow: none; }
  html[data-stile="material"] .tile--active:hover { transform: none; background: var(--m4); border: 0; }
  html[data-stile="material"] .tile--active .tile-bottom { color: var(--mp); }
  html[data-stile="material"] .tile--active .tile-bottom::after { background: var(--mp); border-radius: 999px; }
  html[data-stile="material"] :is(.game-panel, .finish) { background: var(--m1); border: 0; border-radius: 28px; box-shadow: none; }
  html[data-stile="material"] .ed-dialog { background: var(--m3); border: 0; border-radius: 28px; box-shadow: 0 8px 30px #0008; }
  html[data-stile="material"] .ed-overlay, html[data-stile="material"] dialog.fru-ask::backdrop { background: #000000a0; }
  html[data-stile="material"] .ed-pickrow { background: var(--m2); border-radius: 16px; }

  /* Pulsanti: pieno (azione principale), tinto (le altre), a contorno (in alto) */
  html[data-stile="material"] :is(.nav-button, .plain-button, .ed-tab, .g3-round) { border: 0; border-radius: 999px; box-shadow: none; font-weight: 600; }
  html[data-stile="material"] .nav-button { background: var(--msec); color: var(--monsec); }
  html[data-stile="material"] .nav-button:hover { background: #5b5469; }
  html[data-stile="material"] .nav-button--next, html[data-stile="material"] .plain-button.confirm { background: var(--mp); color: var(--mon); }
  html[data-stile="material"] .nav-button--next:hover, html[data-stile="material"] .plain-button.confirm:hover { background: #e0d0ff; color: var(--mon); }
  html[data-stile="material"] .plain-button { background: var(--msec); color: var(--monsec); }
  html[data-stile="material"] .plain-button:hover { background: #5b5469; color: #fff; }
  html[data-stile="material"] .g3-round { background: var(--msec); color: var(--monsec); }
  html[data-stile="material"] :is(.home-back, .mode-toggle, .pill-btn) { background: transparent; border: 1px solid var(--mout); color: var(--mp); font-weight: 600; }
  html[data-stile="material"] :is(.home-back, .mode-toggle, .pill-btn):hover { background: #d0bcff1f; }
  html[data-stile="material"] .mode-toggle.is-test { background: #f6c61b; border-color: #f6c61b; color: #2a1a05; }
  /* "Tutte le domande" e "▶ Gioca" nei colori dello stile (prima restavano oro). */
  html[data-stile="material"] .pick-file--all { background: var(--mp); color: var(--mon); border-color: transparent; }
  html[data-stile="material"] .pick-go { background: color-mix(in srgb, currentColor 16%, transparent); }
  html[data-stile="material"] .order-pick .is-on { background: var(--mp); color: var(--mon); }

  /* Schede e scelte a segmenti */
  html[data-stile="material"] .ed-tab { background: transparent; color: var(--muted); box-shadow: inset 0 0 0 1px var(--mout); }
  html[data-stile="material"] .ed-tab.is-on { background: var(--msec); color: var(--monsec); box-shadow: none; }
  html[data-stile="material"] .ed-seg { border: 1px solid var(--mout); border-radius: 999px; }
  html[data-stile="material"] .ed-seg button { background: transparent; color: var(--text); font-weight: 600; }
  html[data-stile="material"] .ed-seg button + button { border-left: 1px solid var(--mout); }
  html[data-stile="material"] .ed-seg button.is-on { background: var(--msec); color: var(--monsec); }

  /* Campi: con il contorno, come nelle app Android */
  html[data-stile="material"] :is(.g3-input, .ed-input, .ed-field input:not([type=checkbox]):not([type=radio]):not([type=color]), .ed-field select, .ed-field textarea, select) {
    background: transparent; border: 1px solid var(--mout); border-radius: 12px; color: var(--text); }
  html[data-stile="material"] :is(.g3-input, .ed-input, .ed-field input, .ed-field select, .ed-field textarea, select):focus { outline: 2px solid var(--mp); outline-offset: -1px; border-color: var(--mp); }
  html[data-stile="material"] select option { background: var(--m3); color: var(--text); }
  html[data-stile="material"] .suggest.suggest { background: var(--m3); color: var(--text); border: 1px solid var(--moutv); border-radius: 12px; box-shadow: 0 8px 30px #0008; }
  html[data-stile="material"] :is(.suggest button:hover, .suggest button.on, select option:hover, select option:focus-visible) { background: var(--m4); }
  html[data-stile="material"] select option:checked { color: var(--mp); }
  @supports (appearance: base-select) {
    html[data-stile="material"] ::picker(select) { background: var(--m3); color: var(--text); border: 1px solid var(--moutv); border-radius: 12px; box-shadow: 0 8px 30px #0008; }
  }
  /* Jeopardy: caselle tonde senza cornice */
  html[data-stile="material"] .jp-cell { border-color: transparent; border-radius: 18px; }
  html[data-stile="material"] :is(.jp-cat, .jp-team) { border-radius: 18px; }
</style>`);
/* Stile Material per tutti i giochi: invece di riscrivere a mano ogni gioco, per ogni regola del CSS
   classico che usa il viola si crea la sua versione Material (sotto html[data-stile="material"]):
   sfumature viola → superficie piatta, fondi viola → toni Material, bordi viola → invisibili,
   bagliori viola → niente. Le regole scritte a mano qui sotto (fru-material) vengono dopo e vincono. */
function lookPurples(text) {
  const out = [];
  text.replace(/#([0-9a-f]{3,8})\b|rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/gi, (m, hex, r, g, b) => {
    if (hex) {
      if (![3, 4, 6, 8].includes(hex.length)) return m;
      const f = hex.length <= 4 ? [...hex].map(c => c + c).join("") : hex;
      [r, g, b] = [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16));
    }
    const [h, s, l] = lookHsl(+r, +g, +b);
    if (s >= .08 && h >= 250 && h <= 305) out.push(l);
    return m;
  });
  return out;
}
function lookSplitSel(sel) {
  const parts = []; let depth = 0, cur = "";
  for (const c of sel) { if (c === "(") depth++; if (c === ")") depth--; if (c === "," && !depth) { parts.push(cur); cur = ""; } else cur += c; }
  return [...parts, cur].map(p => p.trim()).filter(Boolean);
}
function lookMaterialRule(r) {
  const st = r.style, decl = [];
  const bg = ["background", "background-image", "background-color"].map(p => st.getPropertyValue(p)).join(" ");
  const ls = lookPurples(bg);
  if (ls.length) {
    if (/gradient\(/.test(bg)) decl.push("background: var(--m3)");
    else { const l = ls[0]; decl.push("background: " + (l < .2 ? "var(--m2)" : l < .6 ? "var(--msec)" : "var(--mp)")); }
    // Il colore della scritta di questa regola si ripete: una regola più generica riscritta (.jp-cell, oro con
    // la scritta scura) non deve coprirlo (.br-cat-random, fondo scuro con la scritta chiara).
    const col = st.getPropertyValue("color"); if (col && !lookPurples(col).length) decl.push("color: " + col);
  }
  // Fondo colorato non viola (oro, rosso, verde…): si riscrive uguale, così la versione piatta di una regola più
  // generica (.pick-file) non lo copre (.pick-file--all resta oro con le scritte scure).
  else if (lookColors(bg).some(c => !c.purple && !c.white && c.a >= .5)) {
    const full = st.getPropertyValue("background");
    if (full) decl.push("background: " + full);
    else for (const p of ["background-image", "background-color"]) { const v = st.getPropertyValue(p); if (v) decl.push(p + ": " + v); }
    if (st.getPropertyValue("color")) decl.push("color: " + st.getPropertyValue("color"));
  }
  const border = ["border", "border-color", "border-top", "border-bottom", "border-left", "border-right", "border-top-color", "border-bottom-color", "border-left-color", "border-right-color", "outline"].map(p => st.getPropertyValue(p)).join(" ");
  if (lookPurples(border).length) decl.push("border-color: transparent");
  if (lookPurples(st.getPropertyValue("box-shadow")).length) decl.push("box-shadow: none");
  if (lookPurples(st.getPropertyValue("text-shadow")).length) decl.push("text-shadow: none");
  if (lookPurples(st.getPropertyValue("filter")).length) decl.push("filter: none");
  if (!decl.length) return "";
  return lookSplitSel(r.selectorText).map(s => `html:is([data-stile="material"], .fru-scuro) ${s.replace(/^(html|body)\b/, "")}`).join(", ") + " { " + decl.join("; ") + " }";
}
function lookMaterialBuild() {
  const walk = list => [...list].map(r => r.selectorText ? lookMaterialRule(r) : r.media ? (x => x ? `@media ${r.media.mediaText} { ${x} }` : "")(walk(r.cssRules)) : "").filter(Boolean).join("\n");
  let css = "";
  for (const sh of document.styleSheets) { if (sh.ownerNode?.id === "fru-material") continue; let rules; try { rules = sh.cssRules; } catch { continue; } css += walk(rules) + "\n"; }
  const el = document.createElement("style"); el.id = "fru-material-auto"; el.textContent = css;
  document.getElementById("fru-material").before(el);
}
// Dopo il caricamento: così si leggono anche le regole di sessione.js e app.js, che arrivano dopo editor.js.
addEventListener("DOMContentLoaded", () => { lookMaterialBuild(); lookLightBuild(); });

/* ---------- Stili chiari: Quaderno e Nuvola ----------
   Frugames nasce scuro con le scritte bianche. Per gli stili chiari, come per Material, da ogni regola
   del CSS classico si crea la sua versione chiara (sotto html.fru-chiaro): fondi viola → bianco o grigio
   chiaro, scritte bianche → scure, scritte colorate chiare (verde, rosso, oro) → la stessa tinta scura.
   I fondi che non sono viola (pulsanti rossi, verdi, oro…) si riscrivono uguali, così una regola più
   generica resa chiara non li copre. Le regole scritte a mano di ogni stile vengono dopo e vincono. */
const LOOK_STILI = [["classico", "✨ Classico"], ["material", "▢ Material"], ["mal", "📘 Quaderno"], ["ani", "☁️ Nuvola"], ["w7", "🪟 Windows 7"], ["w95", "💾 Windows 95"]];
const LOOK_CHIARI = ["mal", "ani", "w7", "w95"];
function lookStileOk(s) { return LOOK_STILI.some(([v]) => v === s) ? s : "classico"; }
// I due stili nuovi hanno anche la modalità scura (scuro = true): classe fru-scuro invece di fru-chiaro.
function lookSetStile(s, scuro) {
  s = lookStileOk(s);
  const due = LOOK_CHIARI.includes(s), root = document.documentElement;
  root.dataset.stile = s;
  root.classList.toggle("fru-chiaro", due && !scuro);
  root.classList.toggle("fru-scuro", due && !!scuro);
}
// Tutti i colori di un testo CSS: [r, g, b, alfa] con tinta, saturazione e luminosità.
function lookColors(text) {
  const out = [];
  text.replace(/#([0-9a-f]{3,8})\b|rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*(?:[,/]\s*([\d.]+)(%?))?\s*\)|\b(white|black)\b/gi, (m, hex, r, g, b, a, pc, name) => {
    let al = 1;
    if (name) [r, g, b] = name.toLowerCase() === "white" ? [255, 255, 255] : [0, 0, 0];
    else if (hex) {
      if (![3, 4, 6, 8].includes(hex.length)) return m;
      const f = hex.length <= 4 ? [...hex].map(c => c + c).join("") : hex;
      [r, g, b] = [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16));
      if (f.length === 8) al = parseInt(f.slice(6, 8), 16) / 255;
    } else if (a !== undefined) al = pc ? +a / 100 : +a;
    const [h, sat, l] = lookHsl(+r, +g, +b);
    out.push({h, s: sat, l, a: al, purple: sat >= .08 && h >= 250 && h <= 305, white: sat < .15 && l > .85});
    return m;
  });
  return out;
}
/* Negli stili chiari il colore scelto cambia la tinta dei blu dello stile (pulsanti, titoli, barre, fondi azzurrini):
   ogni variabile tiene la sua luminosità (così il contrasto con le scritte non cambia) e prende la tinta scelta.
   Il viola di Frugames (il colore di partenza) lascia i colori del sito. */
const LOOK_TINTA = ["--bg", "--accent", "--l-soft", "--l-soft2", "--l-tint", "--l-tint2", "--l-acc", "--l-acc2", "--l-link", "--l-hi"];
function lookTintLight(c) {
  const root = document.documentElement;
  for (const v of LOOK_TINTA) root.style.removeProperty(v);
  if (!root.matches(".fru-chiaro, .fru-scuro") || !c || c === LOOK_COLOR) return;
  const cs = getComputedStyle(root), [h, sat] = lookHs(c);
  for (const v of LOOK_TINTA) {
    const m = cs.getPropertyValue(v).trim().match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
    if (!m) continue;
    const rgb = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)), os = lookHsl(...rgb)[1];
    const ns = sat < .08 ? Math.min(os, .06) : os, want = lookLum(rgb);
    let lo = 0, hi = 1;
    for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2; if (lookLum(lookRgb(h, ns, mid)) < want) lo = mid; else hi = mid; }
    root.style.setProperty(v, "#" + lookRgb(h, ns, (lo + hi) / 2).map(x => x.toString(16).padStart(2, "0")).join("") + (m[2] || ""));
  }
}
function lookLightRule(r) {
  const st = r.style, decl = [];
  const bgText = ["background", "background-image", "background-color"].map(p => st.getPropertyValue(p)).join(" ");
  const bg = lookColors(bgText), col = lookColors(st.getPropertyValue("color"))[0];
  const purpleBg = bg.some(c => c.purple && c.a > .02);
  const otherBg = !purpleBg && bg.some(c => !c.purple && !c.white && c.a >= .5);
  let onAcc = false;
  if (purpleBg) {
    const p = bg.find(c => c.purple);
    if (/gradient\(/.test(bgText)) decl.push("background: var(--l-card)");
    else if (p.a < .5) decl.push("background: var(--l-tint)");
    else if (p.l < .25) decl.push("background: var(--l-card)");
    else if (p.l < .6) decl.push("background: var(--l-soft)");
    else { decl.push("background: var(--l-acc)", "color: var(--l-onacc)"); onAcc = true; }
  } else if (otherBg) {
    // Fondo colorato (rosso, verde, oro…): resta com'è, anche se una regola più generica diventa chiara.
    const full = st.getPropertyValue("background");
    if (full) decl.push("background: " + full);
    else { for (const p of ["background-image", "background-color"]) { const v = st.getPropertyValue(p); if (v) decl.push(p + ": " + v); } }
    // Fondo colorato scuro senza un colore per la scritta: prima la scritta era bianca (dalla pagina), resta bianca.
    if (!col && bg.filter(c => !c.white && c.a >= .5).every(c => c.l < .5)) decl.push("color: #fff");
  } else if (bg.length && bg.every(c => c.white)) decl.push(bg.some(c => c.a >= .5) ? "background: var(--l-card)" : "background: var(--l-tint)");
  const bTxt = ["border", "border-color", "border-top", "border-bottom", "border-left", "border-right", "border-top-color", "border-bottom-color", "border-left-color", "border-right-color", "outline"].map(p => st.getPropertyValue(p)).join(" ");
  const bc = lookColors(bTxt);
  if (bc.some(c => c.purple || (c.white && c.a < .6))) decl.push("border-color: var(--l-line)");
  else if (bc.some(c => c.white)) decl.push("border-color: var(--l-acc)");
  if (lookColors(st.getPropertyValue("box-shadow")).some(c => c.purple || c.white)) decl.push("box-shadow: none");
  if (st.getPropertyValue("text-shadow") && !otherBg) decl.push("text-shadow: none");
  if (lookColors(st.getPropertyValue("filter")).some(c => c.purple || c.white)) decl.push("filter: none");
  if (col && !onAcc) {
    if (otherBg) decl.push("color: " + st.getPropertyValue("color"));
    // Scritta bianca su un pulsante il cui fondo colorato sta nelle varianti (.jp-pt → .jp-pt.minus rosso): resta bianca.
    else if (col.white && lookSelOf(r).some(x => lookColoredSels.some(c => c !== x && c.startsWith(x) && /^[.:[]/.test(c.slice(x.length))))) {}
    else if (col.white) decl.push(col.a < .8 ? "color: var(--muted)" : "color: var(--text)");
    else if (col.purple) decl.push(col.l > .8 ? "color: var(--muted)" : "color: var(--l-link)");
    // Scritta colorata che sul bianco si legge poco (oro, verde chiaro, rosa…): la stessa tinta, scura.
    else if (1.05 / (lookLum(lookRgb(col.h, Math.min(1, col.s), col.l)) + .05) < 4) decl.push(`color: hsl(${Math.round(col.h)} ${Math.round(Math.min(1, col.s) * 100)}% 30%)`);
  }
  if (!decl.length) return "";
  return lookSplitSel(r.selectorText).map(x => `html.fru-chiaro ${x.replace(/^(html|body)\b/, "")}`).join(", ") + " { " + decl.join("; ") + " }";
}
const lookSelOf = r => lookSplitSel(r.selectorText);
let lookColoredSels = [];
function lookLightBuild() {
  // Prima passata: i selettori con un fondo colorato che non è viola (rosso, verde, oro…).
  const coloredOf = list => [...list].flatMap(r => r.selectorText
    ? (b => b.some(c => !c.purple && !c.white && c.a >= .5) && !b.some(c => c.purple) ? lookSelOf(r) : [])(lookColors(["background", "background-image", "background-color"].map(p => r.style.getPropertyValue(p)).join(" ")))
    : r.cssRules ? coloredOf(r.cssRules) : []);
  lookColoredSels = [];
  for (const sh of document.styleSheets) { if (/^fru-(material|chiaro)/.test(sh.ownerNode?.id || "")) continue; try { lookColoredSels.push(...coloredOf(sh.cssRules)); } catch {} }
  const walk = list => [...list].map(r => r.selectorText ? lookLightRule(r) : r.media ? (x => x ? `@media ${r.media.mediaText} { ${x} }` : "")(walk(r.cssRules)) : "").filter(Boolean).join("\n");
  let css = "";
  for (const sh of document.styleSheets) { if (/^fru-(material|chiaro)/.test(sh.ownerNode?.id || "")) continue; let rules; try { rules = sh.cssRules; } catch { continue; } css += walk(rules) + "\n"; }
  const el = document.createElement("style"); el.id = "fru-chiaro-auto"; el.textContent = css;
  document.getElementById("fru-chiaro").before(el);
}
// Le regole a mano dei due stili (dopo quelle automatiche, così vincono).
document.head.insertAdjacentHTML("beforeend", `<style id="fru-chiaro">
  /* Tutti i colori stanno in variabili: la modalità scura (html.fru-scuro) cambia solo le variabili
     e il colore scelto in Stile e colori ne cambia la tinta (lookTintLight). */
  /* 📘 Quaderno (codice "mal"): bianco e blu, Verdana, angoli quasi squadrati,
     bordi grigi sottili, finestre con la barra blu in alto. */
  html[data-stile="mal"] {
    --bg: #e1e7f5; --text: #323232; --muted: #555; --line: #bebebe; --accent: #1c439b; --shadow: none;
    --l-card: #fff; --l-panel: #fff; --l-soft: #e1e7f5; --l-soft2: #d0d9ee; --l-tint: #2e51a212; --l-tint2: #f4f6fc;
    --l-acc: #2e51a2; --l-acc2: #4065ba; --l-onacc: #fff; --l-line: #bebebe; --l-link: #1c439b; --l-hi: #2e51a2;
    --l-sh: none; --l-sh2: none;
    font-family: Verdana, Arial, sans-serif;
  }
  html[data-stile="mal"].fru-scuro {
    --bg: #121212; --text: #e6e6e6; --muted: #a8a8a8; --line: #3a3a3a; --accent: #9db4ec;
    --l-card: #1e1e1e; --l-panel: #1a1a1a; --l-soft: #262b38; --l-soft2: #313849; --l-tint: #2e51a22e; --l-tint2: #232838;
    --l-line: #3a3a3a; --l-link: #9db4ec;
  }
  html[data-stile="mal"] body { background: var(--bg); }
  html[data-stile="mal"] :is(.tile, .pick-file) { background: var(--l-card); border: 1px solid var(--l-line); border-radius: 2px; box-shadow: none; }
  html[data-stile="mal"] .tile h2 { color: var(--l-link); }
  html[data-stile="mal"] :is(.tile--active, .pick-file):hover { transform: none; background: var(--l-tint2); border-color: var(--l-acc); }
  html[data-stile="mal"] .tile--active .tile-bottom { color: var(--l-link); }
  html[data-stile="mal"] .tile--active .tile-bottom::after { background: var(--l-hi); border-radius: 0; }
  html[data-stile="mal"] :is(.game-panel, .finish, .ed-dialog, .pick-card) { background: var(--l-panel); border: 1px solid var(--l-line); border-top: 5px solid var(--l-acc); border-radius: 2px; box-shadow: none; }
  html[data-stile="mal"] :is(.nav-button, .plain-button, .ed-tab, .g3-round) { background: var(--l-soft); color: var(--l-link); border: 1px solid var(--l-line); border-radius: 2px; box-shadow: none; text-shadow: none; }
  html[data-stile="mal"] :is(.nav-button, .plain-button, .g3-round):hover { background: var(--l-soft2); color: var(--l-link); }
  html[data-stile="mal"] :is(.nav-button--next, .plain-button.confirm, .ed-tab.is-on, .pick-file--all) { background: var(--l-acc); border-color: var(--l-acc); color: var(--l-onacc); }
  html[data-stile="mal"] :is(.nav-button--next, .plain-button.confirm):hover { background: var(--l-acc2); color: var(--l-onacc); }
  html[data-stile="mal"] :is(.home-back, .mode-toggle, .pill-btn) { background: var(--l-card); border: 1px solid var(--l-line); border-radius: 2px; color: var(--l-link); box-shadow: none; }
  html[data-stile="mal"] :is(.home-back, .mode-toggle, .pill-btn):hover { background: var(--l-soft); }
  html[data-stile="mal"] .ed-seg { border: 1px solid var(--l-line); border-radius: 2px; }
  html[data-stile="mal"] .ed-seg button { background: var(--l-card); color: var(--l-link); }
  html[data-stile="mal"] .ed-seg button.is-on { background: var(--l-acc); color: var(--l-onacc); }
  html[data-stile="mal"] :is(.g3-input, .ed-input, .ed-field input:not([type=checkbox]):not([type=radio]):not([type=color]), .ed-field select, .ed-field textarea, select) {
    background: var(--l-card); border: 1px solid var(--l-line); border-radius: 2px; color: var(--text); }
  html[data-stile="mal"] :is(.jp-cell, .jp-cat, .jp-team) { border-radius: 2px; }

  /* ☁️ Nuvola (codice "ani"): grigio-azzurro, schede che galleggiano con un'ombra
     leggera, azzurro, angoli un po' tondi. */
  html[data-stile="ani"] {
    --bg: #edf1f5; --text: #3d4f61; --muted: #647380; --line: #e0e8ef; --accent: #1b84c4; --shadow: 0 14px 30px #49505714, 0 4px 4px #676e7608;
    --l-card: #fff; --l-panel: #fafbfc; --l-soft: #f1f4f8; --l-soft2: #e4ebf2; --l-tint: #3db4f214; --l-tint2: #f1f8fe;
    --l-acc: #3577ff; --l-acc2: #2563e6; --l-onacc: #fff; --l-line: #e0e8ef; --l-link: #1b84c4; --l-hi: #3db4f2;
    --l-sh: 0 2px 6px #4950571f; --l-sh2: 0 14px 30px #49505726;
    font-family: Overpass, Roboto, "Segoe UI", system-ui, sans-serif;
  }
  html[data-stile="ani"].fru-scuro {
    --bg: #0b1622; --text: #d3dde6; --muted: #9fadbd; --line: #1f2a3a; --accent: #3db4f2; --shadow: 0 14px 30px #00000040;
    --l-card: #151f2e; --l-panel: #131c29; --l-soft: #1b2738; --l-soft2: #22314a; --l-tint: #3db4f21f; --l-tint2: #1a2a3e;
    --l-line: #1f2a3a; --l-link: #3db4f2; --l-sh: 0 2px 6px #00000040; --l-sh2: 0 14px 30px #00000066;
  }
  html[data-stile="ani"] body { background: var(--bg); }
  html[data-stile="ani"] :is(h1, h2, h3, .tile-bottom) { font-weight: 800; }
  html[data-stile="ani"] :is(.tile, .pick-file) { background: var(--l-card); border: 0; border-radius: 6px; box-shadow: var(--shadow); }
  html[data-stile="ani"] .tile h2 { color: var(--text); }
  html[data-stile="ani"] :is(.tile--active, .pick-file):hover { transform: translateY(-3px); background: var(--l-card); border: 0; box-shadow: var(--l-sh2); }
  html[data-stile="ani"] .tile--active .tile-bottom { color: var(--l-link); }
  html[data-stile="ani"] .tile--active .tile-bottom::after { background: var(--l-hi); border-radius: 999px; }
  html[data-stile="ani"] :is(.game-panel, .finish, .ed-dialog, .pick-card) { background: var(--l-panel); border: 0; border-radius: 8px; box-shadow: var(--shadow); }
  html[data-stile="ani"] :is(.nav-button, .plain-button, .ed-tab, .g3-round) { background: var(--l-card); color: var(--text); border: 0; border-radius: 6px; box-shadow: var(--l-sh); text-shadow: none; }
  html[data-stile="ani"] :is(.nav-button, .plain-button, .g3-round):hover { background: var(--l-tint2); color: var(--l-link); }
  html[data-stile="ani"] :is(.nav-button--next, .plain-button.confirm, .ed-tab.is-on, .pick-file--all) { background: var(--l-acc); color: var(--l-onacc); }
  html[data-stile="ani"] :is(.nav-button--next, .plain-button.confirm):hover { background: var(--l-acc2); color: var(--l-onacc); }
  html[data-stile="ani"] :is(.home-back, .mode-toggle, .pill-btn) { background: var(--l-card); border: 0; border-radius: 6px; color: var(--text); box-shadow: var(--l-sh); }
  html[data-stile="ani"] :is(.home-back, .mode-toggle, .pill-btn):hover { color: var(--l-link); }
  html[data-stile="ani"] .ed-seg { border: 0; border-radius: 6px; box-shadow: var(--l-sh); }
  html[data-stile="ani"] .ed-seg button { background: var(--l-card); color: var(--text); }
  html[data-stile="ani"] .ed-seg button + button { border-left: 1px solid var(--l-line); }
  html[data-stile="ani"] .ed-seg button.is-on { background: var(--l-acc); color: var(--l-onacc); }
  html[data-stile="ani"] :is(.g3-input, .ed-input, .ed-field input:not([type=checkbox]):not([type=radio]):not([type=color]), .ed-field select, .ed-field textarea, select) {
    background: var(--l-card); border: 1px solid var(--l-line); border-radius: 6px; color: var(--text); }
  html[data-stile="ani"] :is(.jp-cell, .jp-cat, .jp-team) { border-radius: 6px; }

  /* 🪟 Windows 7 (codice "w7"): sfondo blu sfumato, riquadri "di vetro" azzurrini con il bordo chiaro,
     pulsanti lucidi grigi che diventano azzurri sotto il mouse, Segoe UI, angoli appena tondi. */
  html[data-stile="w7"] {
    --bg: #1e5f9e; --text: #1e1e1e; --muted: #4c5a67; --line: #8fb3d6; --accent: #1e5f9e; --shadow: 0 6px 18px #0b2a4a55;
    --l-card: #ffffff; --l-panel: #eef5fc; --l-soft: #f0f0f0; --l-soft2: #dbeefc; --l-tint: #3c7fb11a; --l-tint2: #e5f3fb;
    --l-acc: #2b78c5; --l-acc2: #3c8fdf; --l-onacc: #fff; --l-line: #8fb3d6; --l-link: #1d5a96; --l-hi: #3c7fb1;
    --l-sh: 0 1px 2px #0b2a4a33; --l-sh2: 0 6px 18px #0b2a4a55;
    font-family: "Segoe UI", Tahoma, sans-serif;
  }
  html[data-stile="w7"].fru-scuro {
    --bg: #0c2440; --text: #e4ecf4; --muted: #a9b8c8; --line: #2f5478; --accent: #6fb3f0;
    --l-card: #17283d; --l-panel: #13233a; --l-soft: #22374f; --l-soft2: #2a4564; --l-tint: #3c7fb133; --l-tint2: #1c3550;
    --l-line: #2f5478; --l-link: #8cc4f5;
  }
  html[data-stile="w7"] body { background: linear-gradient(160deg, color-mix(in srgb, var(--bg) 70%, #fff) 0%, var(--bg) 45%, color-mix(in srgb, var(--bg) 70%, #000) 100%) fixed; }
  html[data-stile="w7"] :is(.game-panel, .finish, .ed-dialog, .pick-card) { background: linear-gradient(180deg, #ffffffcc, #ffffff00 70px), var(--l-panel); border: 1px solid #ffffffb0; outline: 1px solid var(--l-line); border-radius: 7px; box-shadow: var(--shadow); }
  html[data-stile="w7"] :is(.tile, .pick-file) { background: linear-gradient(180deg, #ffffffee, #ffffff00 40%), var(--l-card); border: 1px solid var(--l-line); border-radius: 5px; box-shadow: var(--l-sh); }
  html[data-stile="w7"] .tile h2 { color: var(--l-link); }
  html[data-stile="w7"] :is(.tile--active, .pick-file):hover { transform: none; background: linear-gradient(180deg, #fafdff, var(--l-tint2)); border-color: var(--l-hi); }
  html[data-stile="w7"] .tile--active .tile-bottom { color: var(--l-link); }
  html[data-stile="w7"] .tile--active .tile-bottom::after { background: var(--l-hi); border-radius: 2px; }
  html[data-stile="w7"] :is(.nav-button, .plain-button, .ed-tab, .g3-round, .home-back, .mode-toggle, .pill-btn) {
    background: linear-gradient(180deg, #f2f2f2 0%, #ebebeb 45%, #dddddd 50%, #cfcfcf 100%); color: #1e1e1e; border: 1px solid #707070; border-radius: 3px; box-shadow: inset 0 0 0 1px #ffffffaa; text-shadow: none; }
  html[data-stile="w7"] :is(.nav-button, .plain-button, .g3-round, .home-back, .mode-toggle, .pill-btn):hover {
    background: linear-gradient(180deg, #eaf6fd 0%, #d9f0fc 45%, #bee6fd 50%, #a7d9f5 100%); border-color: #3c7fb1; color: #1e1e1e; }
  html[data-stile="w7"] :is(.nav-button--next, .plain-button.confirm, .ed-tab.is-on, .pick-file--all) {
    background: linear-gradient(180deg, color-mix(in srgb, var(--l-acc) 55%, #fff) 0%, var(--l-acc) 50%, color-mix(in srgb, var(--l-acc) 80%, #000) 100%); border-color: color-mix(in srgb, var(--l-acc) 70%, #000); color: #fff; }
  html[data-stile="w7"] :is(.nav-button--next, .plain-button.confirm):hover { filter: brightness(1.1); color: #fff; }
  html[data-stile="w7"] .ed-seg { border: 1px solid #707070; border-radius: 3px; }
  html[data-stile="w7"] .ed-seg button { background: linear-gradient(180deg, #f2f2f2, #dddddd 50%, #cfcfcf); color: #1e1e1e; }
  html[data-stile="w7"] .ed-seg button.is-on { background: var(--l-acc); color: #fff; }
  html[data-stile="w7"] :is(.g3-input, .ed-input, .ed-field input:not([type=checkbox]):not([type=radio]):not([type=color]), .ed-field select, .ed-field textarea, select) {
    background: var(--l-card); border: 1px solid #abadb3; border-top-color: #707070; border-radius: 2px; color: var(--text); }
  html[data-stile="w7"] :is(.jp-cell, .jp-cat, .jp-team) { border-radius: 4px; }
  html[data-stile="w7"].fru-scuro :is(.nav-button, .plain-button, .ed-tab, .g3-round, .home-back, .mode-toggle, .pill-btn, .ed-seg button) {
    background: linear-gradient(180deg, #3a4f68, #2b3d53 50%, #22324a); color: var(--text); border-color: #536b86; }
  html[data-stile="w7"].fru-scuro :is(.game-panel, .finish, .ed-dialog, .pick-card) { background: linear-gradient(180deg, #ffffff1f, #ffffff00 70px), var(--l-panel); border-color: #ffffff30; }
  html[data-stile="w7"].fru-scuro :is(.tile, .pick-file:not(.pick-file--all)) { background: var(--l-card); }

  /* 💾 Windows 95 (codice "w95"): fondo verde acqua, finestre grigie in rilievo con la barra blu in alto,
     pulsanti squadrati con il bordo chiaro sopra e scuro sotto (premuti: al contrario), niente angoli tondi. */
  html[data-stile="w95"] {
    --bg: #008080; --text: #000; --muted: #3a3a3a; --line: #808080; --accent: #000080; --shadow: none;
    --l-card: #c0c0c0; --l-panel: #c0c0c0; --l-soft: #c0c0c0; --l-soft2: #d4d0c8; --l-tint: #00008014; --l-tint2: #d4d0c8;
    --l-acc: #000080; --l-acc2: #1084d0; --l-onacc: #fff; --l-line: #808080; --l-link: #000080; --l-hi: #000080;
    --l-sh: none; --l-sh2: none;
    --w95-up: inset -1px -1px #0a0a0a, inset 1px 1px #fff, inset -2px -2px #808080, inset 2px 2px #dfdfdf;
    --w95-down: inset -1px -1px #fff, inset 1px 1px #0a0a0a, inset -2px -2px #dfdfdf, inset 2px 2px #808080;
    font-family: "MS Sans Serif", "Microsoft Sans Serif", Tahoma, Arial, sans-serif;
  }
  html[data-stile="w95"].fru-scuro {
    --bg: #002b2b; --text: #e8e8e8; --muted: #b8b8b8; --line: #5a5a5a; --accent: #7f9cff;
    --l-card: #3a3a3a; --l-panel: #333; --l-soft: #3a3a3a; --l-soft2: #4a4a4a; --l-tint: #7f9cff22; --l-tint2: #444;
    --l-line: #5a5a5a; --l-link: #a9bcff;
    --w95-up: inset -1px -1px #000, inset 1px 1px #777, inset -2px -2px #222, inset 2px 2px #555;
    --w95-down: inset -1px -1px #777, inset 1px 1px #000, inset -2px -2px #555, inset 2px 2px #222;
  }
  html[data-stile="w95"] body { background: var(--bg); }
  html[data-stile="w95"] :is(.tile, .pick-file, .pick-card, .game-panel, .finish, .ed-dialog, .nav-button, .plain-button, .ed-tab, .g3-round, .home-back, .mode-toggle, .pill-btn, .ed-seg, .ed-seg button, .g3-input, .ed-input, input, select, textarea, .jp-cell, .jp-cat, .jp-team, .ed-card, .t5-row, .br-cat, .ed-note) { border-radius: 0; }
  html[data-stile="w95"] :is(.game-panel, .finish, .ed-dialog, .pick-card) { background: var(--l-panel); border: 0; border-top: 22px solid var(--l-acc); box-shadow: var(--w95-up); }
  html[data-stile="w95"] :is(.tile, .pick-file) { background: var(--l-card); border: 0; box-shadow: var(--w95-up); }
  html[data-stile="w95"] .tile h2 { color: var(--text); }
  html[data-stile="w95"] :is(.tile--active, .pick-file):hover { transform: none; background: var(--l-soft2); }
  html[data-stile="w95"] :is(.tile--active, .pick-file):active { box-shadow: var(--w95-down); }
  html[data-stile="w95"] .tile--active .tile-bottom { color: var(--l-link); }
  html[data-stile="w95"] .tile--active .tile-bottom::after { background: var(--l-hi); }
  html[data-stile="w95"] :is(.nav-button, .plain-button, .ed-tab, .g3-round, .home-back, .mode-toggle, .pill-btn) {
    background: var(--l-card); color: var(--text); border: 0; box-shadow: var(--w95-up); text-shadow: none; font-weight: 700; }
  html[data-stile="w95"] :is(.nav-button, .plain-button, .g3-round, .home-back, .mode-toggle, .pill-btn):hover { background: var(--l-soft2); color: var(--text); }
  html[data-stile="w95"] :is(.nav-button, .plain-button, .g3-round, .home-back, .mode-toggle, .pill-btn, .ed-tab):active { box-shadow: var(--w95-down); }
  html[data-stile="w95"] :is(.nav-button--next, .plain-button.confirm, .ed-tab.is-on, .pick-file--all) { background: var(--l-acc); color: var(--l-onacc); }
  html[data-stile="w95"] :is(.nav-button--next, .plain-button.confirm):hover { background: var(--l-acc2); color: var(--l-onacc); }
  html[data-stile="w95"] .ed-seg { border: 0; box-shadow: var(--w95-up); }
  html[data-stile="w95"] .ed-seg button { background: var(--l-card); color: var(--text); }
  html[data-stile="w95"] .ed-seg button.is-on { background: var(--l-acc); color: var(--l-onacc); box-shadow: var(--w95-down); }
  html[data-stile="w95"] :is(.g3-input, .ed-input, .ed-field input:not([type=checkbox]):not([type=radio]):not([type=color]), .ed-field select, .ed-field textarea, select) {
    background: #fff; border: 0; box-shadow: var(--w95-down); color: #000; }
  html[data-stile="w95"].fru-scuro :is(.g3-input, .ed-input, .ed-field input:not([type=checkbox]):not([type=radio]):not([type=color]), .ed-field select, .ed-field textarea, select) { background: #1e1e1e; color: var(--text); }

  /* Windows: le scritte direttamente sullo sfondo (blu o verde acqua) sono bianche. */
  html:is([data-stile="w7"], [data-stile="w95"]) :is(.progress, .progress *, .keyboard-note, .menu-head .eyebrow) { color: #fff; }

  /* In comune (chiaro e scuro): campi e scelte leggibili, segno del campo attivo nel colore dello stile. */
  html.fru-chiaro { color-scheme: light; }
  html:is(.fru-chiaro, .fru-scuro) select option { background: var(--l-card); color: var(--text); }
  html:is(.fru-chiaro, .fru-scuro) .suggest.suggest { background: var(--l-card); color: var(--text); border: 1px solid var(--l-line); box-shadow: var(--shadow, 0 8px 24px #0003); }
  html:is(.fru-chiaro, .fru-scuro) :is(.suggest button:hover, .suggest button.on, select option:hover, select option:focus-visible) { background: var(--l-soft2); }
  html:is(.fru-chiaro, .fru-scuro) select option:checked { color: var(--l-acc); }
  @supports (appearance: base-select) {
    html:is(.fru-chiaro, .fru-scuro) ::picker(select) { background: var(--l-card); color: var(--text); border: 1px solid var(--l-line); box-shadow: 0 8px 24px #0003; }
  }
  html:is(.fru-chiaro, .fru-scuro) :is(.g3-input, .ed-input, .ed-field input, .ed-field select, .ed-field textarea, select):focus { outline: 2px solid var(--l-acc); outline-offset: -1px; }
  /* Carriere: il fondo degli indizi viene da una variabile (un colore per giro), la regola automatica non lo vede. */
  html.fru-chiaro :is(.fact-date, .fact-text) { color: #fff; }
  html:is(.fru-chiaro, .fru-scuro) .mode-toggle.is-test { background: #f6c61b; border-color: #f6c61b; color: #2a1a05; }
  html:is(.fru-chiaro, .fru-scuro) .pick-go { background: color-mix(in srgb, currentColor 14%, transparent); }
  html:is([data-stile="mal"], [data-stile="w7"], [data-stile="w95"]) .pick-go { border-radius: 2px; }
  html:is(.fru-chiaro, .fru-scuro) .order-pick .is-on { background: var(--l-acc); color: var(--l-onacc); }
  /* Modalità scura: le regole automatiche dello stile Material (fondi viola → superfici piatte) usano
     queste variabili; qui prendono i colori dello stile. */
  html.fru-scuro { --m1: var(--l-panel); --m2: var(--l-card); --m3: var(--l-card); --m4: var(--l-soft2); --msec: var(--l-soft); --monsec: var(--text);
    --mp: var(--l-link); --mon: var(--bg); --mout: var(--l-line); --moutv: var(--l-line); }
</style>`);

/* Suggerimenti dei campi di testo (data-list="id di un <datalist>"): il menù del browser non si può colorare,
   quindi lo disegna l'app nel suo stile. Frecce ↑↓, Invio per scegliere, Esc per chiudere. Un list="…" diventa data-list da solo. */
const sug = Object.assign(document.createElement("div"), { className: "suggest", popover: "manual", role: "listbox" });
let sugIn = null, sugAt = -1, sugPicking = false;
const sugOpen = () => sug.matches(":popover-open");
function sugHide() { if (sugOpen()) sug.hidePopover(); sugIn = null; sugAt = -1; }
function sugShow(inp) {
  const v = inp.value.trim().toLowerCase(), dl = document.getElementById(inp.dataset.list);
  const opts = dl ? [...new Set([...dl.options].map((o) => o.value))].filter((o) => o && o.toLowerCase() !== v && (!v || o.toLowerCase().includes(v))).slice(0, 8) : [];
  if (!opts.length) return sugHide();
  sugIn = inp; sugAt = -1;
  sug.innerHTML = opts.map((o, i) => `<button type="button" role="option" tabindex="-1" data-i="${i}">${edEsc(o)}</button>`).join("");
  const host = inp.closest("dialog[open]") ?? document.body; // dentro la finestra aperta, se no non si può toccare
  if (sug.parentElement !== host) { if (sugOpen()) sug.hidePopover(); host.append(sug); }
  if (!sugOpen()) sug.showPopover();
  const r = inp.getBoundingClientRect(), below = innerHeight - r.bottom >= sug.offsetHeight + 8 || r.top < sug.offsetHeight + 8;
  sug.style.minWidth = r.width + "px";
  sug.style.left = Math.max(8, Math.min(r.left, innerWidth - sug.offsetWidth - 8)) + "px";
  sug.style.top = (below ? r.bottom + 4 : r.top - sug.offsetHeight - 4) + "px";
}
function sugPick(i) {
  const b = sug.children[i], inp = sugIn;
  if (!b || !inp) return;
  inp.value = b.textContent; sugHide();
  sugPicking = true; // l'evento "input" del valore scelto non riapre i suggerimenti
  inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true }));
  sugPicking = false;
}
sug.addEventListener("pointerdown", (e) => e.preventDefault()); // il fuoco resta nel campo
sug.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) sugPick(+b.dataset.i); });
document.addEventListener("focusin", (e) => {
  const t = e.target;
  if (t.matches?.("input[list]")) { t.dataset.list = t.getAttribute("list"); t.removeAttribute("list"); }
  if (t.dataset?.list) { t.setAttribute("aria-autocomplete", "list"); sugShow(t); }
});
document.addEventListener("focusout", (e) => { if (e.target === sugIn) sugHide(); });
document.addEventListener("input", (e) => { if (e.target.dataset?.list && !sugPicking) sugShow(e.target); });
document.addEventListener("keydown", (e) => {
  if (e.target !== sugIn || !sugOpen()) return;
  const n = sug.children.length;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sugAt = (sugAt + (e.key === "ArrowDown" ? 1 : n - 1 + (sugAt < 0))) % n; }
  else if (e.key === "Enter" && sugAt >= 0) { e.preventDefault(); return sugPick(sugAt); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return sugHide(); }
  else return;
  [...sug.children].forEach((b, i) => { b.classList.toggle("on", i === sugAt); b.setAttribute("aria-selected", i === sugAt); });
  sug.children[sugAt]?.scrollIntoView({ block: "nearest" });
}, true);
addEventListener("scroll", () => sugIn && sugShow(sugIn), true);
addEventListener("resize", () => sugIn && sugShow(sugIn));

/* Regola fissa: ogni finestra (.ed-overlay) si chiude con Esc, col tasto Indietro del telefono e toccando fuori,
   come il suo pulsante Annulla/Chiudi (che sa già se in quel momento si può). Se ci hai scritto qualcosa chiede prima. */
const OV_CLOSE = '[data-ed="form-cancel"], [data-ed="modal-cancel"], [data-look="close"], [data-app="close"], [data-fru-news-close]';
let ovDirty = false, ovWatch = null, ovAsking = false;
const ovTop = () => [...document.querySelectorAll(".ed-overlay")].pop();
async function ovClose(o) {
  const b = o?.querySelector(OV_CLOSE);
  if (!b || b.disabled || ovAsking) return;
  if (ovDirty) {
    ovAsking = true;
    const ok = await fruConfirm("Chiudere senza salvare? Quello che hai scritto si perde.", {ok: "Chiudi"});
    ovAsking = false;
    if (!ok) return ovSync();
  }
  b.click();
  ovSync();
}
function ovSync() {
  if (!ovTop()) { ovDirty = false; ovWatch?.destroy(); ovWatch = null; return; }
  if (ovWatch || !("CloseWatcher" in window)) return; // senza CloseWatcher (Firefox): restano Esc e il tocco fuori
  ovWatch = new CloseWatcher();
  ovWatch.onclose = () => { ovWatch = null; ovClose(ovTop()); };
}
new MutationObserver(ovSync).observe(document.body, {childList: true, subtree: true});
document.addEventListener("input", e => { if (e.target.closest?.(".ed-overlay") && !e.target.closest(".suggest")) ovDirty = true; }, true);
document.addEventListener("click", e => { if (e.target.classList?.contains("ed-overlay")) { e.stopImmediatePropagation(); ovClose(e.target); } }, true);
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]") || !ovTop()) return;
  e.preventDefault(); e.stopImmediatePropagation(); ovClose(ovTop());
}, true);
