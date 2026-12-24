"use strict";
/* =====================================================================
   FRUGAMES — SESSIONI e SCHERMO DEL PRESENTATORE
   Sessione: una scaletta di giochi, ognuno con il suo file di domande, preparata prima
   (quiz/_sessioni/<nome>.json). Avviata, mostra solo i suoi giochi come il menù e si sceglie via via cosa fare. Si può giocare a punti: i giocatori
   si scrivono una volta sola, ogni gioco si fa da soli o a squadre, e alla fine di ogni
   gioco i punti vanno nella classifica della sessione (a squadre: a ogni componente).
   La sessione in corso resta salvata nel browser: ricaricando la pagina si riprende.
   Presentatore: presentatore.html, una seconda finestra con domanda, risposta e comandi
   del gioco in corso (si parlano con un BroadcastChannel, sullo stesso PC).
   Usa le funzioni di index.html e di editor.js; tutto gira dopo che la pagina è pronta.
   ===================================================================== */

/* ---------- Dati ---------- */
const SES_DIR = () => dataRoot() + "/_sessioni";
const SES_RUN_KEY = () => "frugames-serata-" + (testMode ? "test" : "veri");
const SES_FILE_GAMES = [4, 12, 13];                     // si sceglie un file preciso
const sesHasOrder = m => SINGLE_FILE_GAMES.includes(m) || m === 14;
const sesTeamDefault = m => [4, 14, 15].includes(m);       // giochi nati a squadre
const sesGameName = m => gameTitle(m) || "Gioco " + m;

let ses = {view: "home", list: [], edit: null, start: null, sources: {}, err: "", msg: "", ask: null};
let sesRun = null;   // la sessione in corso
let sesBack = null;  // per tornare al gioco appena lasciato (solo finché la pagina resta aperta)

function sesSaveRun() {
  try { if (sesRun) localStorage.setItem(SES_RUN_KEY(), JSON.stringify(sesRun)); else localStorage.removeItem(SES_RUN_KEY()); } catch {}
}
function sesLoadRun() {
  try { sesRun = JSON.parse(localStorage.getItem(SES_RUN_KEY())) || null; } catch { sesRun = null; }
}

async function sesLoadList() {
  ses.list = [];
  for (const f of await edList(SES_DIR(), /\.json$/i)) {
    const path = SES_DIR() + "/" + f;
    try { const s = JSON.parse(await fetchText(path)); ses.list.push({name: s.name || fileShow(f.replace(/\.json$/i, "")), games: s.games || [], path}); }
    catch { ses.list.push({name: fileShow(f), games: [], path, broken: true}); }
  }
  ses.list.sort((a, b) => edCmp(a.name, b.name));
}

// I file che si possono scegliere per un gioco (percorsi senza "quiz/" o "test/" davanti).
async function sesSources(m) {
  if (ses.sources[m]) return ses.sources[m];
  const rel = p => p.slice(dataRoot().length + 1), show = f => fileShow(f.replace(/\.(txt|html?)$/i, ""));
  let list = [];
  try {
    if (SINGLE_FILE_GAMES.includes(m)) list = [{v: "", label: m === 7 || m === 14 || m === 16 ? "Tutte le categorie" : "Tutte le domande"}, ...(await listSelections(m)).map(f => ({v: rel(f.path), label: "Gruppo: " + f.name}))];
    else if (m === 4) { await loadJpList(); list = jpGroups.flatMap(g => g.files.map(i => ({v: rel(jpFiles[i].path), label: (jpGroups.length > 1 ? g.name + " · " : "") + show(jpFiles[i].name)}))); }
    else if (m === 12) { await loadLgList(); list = lgGroups.flatMap(g => g.files.map(i => ({v: rel(lgFiles[i].path), label: (lgGroups.length > 1 ? g.name + " · " : "") + show(lgFiles[i].name)}))); }
    else if (m === 13) { await loadPpList(); list = ppGroups.flatMap(g => g.files.map(i => ({v: rel(ppFiles[i].path), label: (ppGroups.length > 1 ? g.name + " · " : "") + show(ppFiles[i].name)}))); }
    else if (m === 14) { await loadTvList(); list = tvFiles.map(f => ({v: rel(f.path), label: show(f.name)})); }
  } catch {}
  return (ses.sources[m] = list);
}
const sesSrcLabel = g => (ses.sources[g.m] || []).find(s => s.v === (g.src || ""))?.label || (g.src ? fileShow(g.src.split("/").pop().replace(/\.(txt|html?)$/i, "")) : "Tutte le domande");

/* ---------- Disegno ---------- */
const sesNotes = () => `${ses.err ? `<div class="ed-note is-error" role="alert">${edEsc(ses.err)} <button type="button" data-ses="noteclose">✕</button></div>` : ""}
    ${ses.msg ? `<div class="ed-note is-ok">${edEsc(ses.msg)} <button type="button" data-ses="noteclose">✕</button></div>` : ""}`;

function sesHtml() {
  // Sessione avviata: stessa schermata del menù dei giochi.
  if (SERVED && ((ses.view === "run" && sesRun) || (ses.view === "start" && ses.start))) return sesShell(ses.view === "start" ? sesStartHtml() : sesRunHtml());
  const top = `<div class="game-top">
      <div class="game-brand"><img class="game-logo" src="frugamesLogo.png" alt="Frugames">${ses.view === "home" ? `<button class="plain-button" type="button" data-ses="landing">← Giochi</button>` : `<button class="plain-button" type="button" data-ses="home">← Sessioni</button>`}</div>
      <div class="progress">🎉 Sessioni${testMode ? " · 🧪 cartella test" : ""}</div>
    </div>`;
  let body;
  if (!SERVED) body = `<div class="ed-empty">Per le sessioni apri Frugames con <strong>Avvia Frugames.bat</strong>.</div>`;
  else if (ses.view === "edit") body = sesEditHtml();
  else body = sesHomeHtml();
  return `<section class="view ed ses">${top}<div class="game-panel ed-panel" id="ses-main">${sesNotes()}${body}</div></section>`;
}

function sesShell(inner) {
  return `
    <section class="view menu ses-menu">
      <header class="menu-head">
        <div class="eyebrow">Sessione giochi</div>
        <h1 class="logo-heading"><button class="logo-button" type="button" aria-label="Frugames: fai girare il logo"><span class="logo-float"><span class="logo-tilt"><span class="logo-spin"><img src="frugamesLogo.png" alt="Frugames" class="home-logo" draggable="false"><span class="logo-gloss" aria-hidden="true"></span></span></span></span></button></h1>
      </header>
      <button class="home-back" type="button" data-ses="home">← Sessioni</button>
      <div class="mode-box"><button class="mode-toggle" type="button" data-ses="presenter" title="Apre una seconda finestra con domande, risposte e comandi">📺 Presentatore</button>${typeof telBtn === "function" ? telBtn("mode-toggle") : ""}</div>
      ${ses.err || ses.msg ? `<div class="ses-notes">${sesNotes()}</div>` : ""}
      ${inner}
    </section>`;
}

function sesHomeHtml() {
  const r = sesRun, n = r ? r.played.filter(Boolean).length : 0;
  const isRun = s => r && edKey(s.name) === edKey(r.name), done = r ? `${n} ${n === 1 ? "gioco fatto" : "giochi fatti"} su ${r.games.length}` : "";
  // La sessione in corso si riprende dal suo «▶ Avvia»; il riquadro qui sopra resta solo se il suo file non c'è più.
  const run = r && !ses.list.some(isRun) ? `<div class="ses-running">
      <div><strong>Sessione in corso: ${edEsc(r.name)}</strong><small>${n} ${n === 1 ? "gioco fatto" : "giochi fatti"} su ${r.games.length}${r.points ? " · a punti" : ""}</small></div>
      <button class="plain-button confirm" type="button" data-ses="resume">▶ Riprendi</button>
      <button class="plain-button ed-del" type="button" data-ses="close">Chiudi la sessione</button>
    </div>` : "";
  return `<h2 class="ed-title">🎉 Sessioni</h2>
    <p class="ed-help">Una sessione è l'elenco dei giochi da fare, ognuno con le sue domande. Preparala prima, poi avviala: compaiono solo i suoi giochi e scegli via via quale fare. Se vuoi, si gioca a punti con la classifica della sessione.</p>
    ${run}
    <div class="ed-toolbar"><button class="plain-button confirm" type="button" data-ses="new">+ Nuova sessione</button></div>
    <div class="ed-cards">${ses.list.length ? ses.list.map((s, i) => `<div class="ed-card">
        <span class="ed-num">🎉</span>
        <div class="ed-card-text"><strong>${edEsc(s.name)}${isRun(s) ? ` <span class="ses-live">▶ in corso · ${done}</span>` : ""}</strong><small>${s.broken ? "file non leggibile" : s.games.length ? s.games.map(g => edEsc(sesGameName(g.m))).join(" · ") : "nessun gioco"}</small></div>
        <div class="ed-card-actions">
          <button class="plain-button confirm" type="button" data-ses="startpick" data-i="${i}" ${s.games.length ? "" : "disabled"}>▶ Avvia</button>
          <button class="plain-button" type="button" data-ses="edit" data-i="${i}">Modifica</button>
          <button class="plain-button ed-del" type="button" data-ses="del" data-i="${i}" aria-label="Elimina">🗑</button></div>
        ${ses.ask === i && isRun(s) ? `<div class="ses-ask"><strong>Questa sessione è in corso (${done}${r.points ? ", a punti" : ""}). Vuoi continuarla?</strong>
          <button class="plain-button confirm" type="button" data-ses="resume">▶ Continua</button>
          <button class="plain-button" type="button" data-ses="startpick" data-i="${i}" data-fresh="1">↺ Ricomincia da capo</button>
          <button class="plain-button" type="button" data-ses="askno">Annulla</button></div>` : ""}
      </div>`).join("") : `<div class="ed-empty">Nessuna sessione preparata. Inizia con «+ Nuova sessione».</div>`}</div>`;
}

function sesEditHtml() {
  const e = ses.edit;
  const rows = e.games.map((g, i) => {
    const src = ses.sources[g.m];
    return `<div class="ed-card ses-row">
        <span class="ed-num">${i + 1}</span>
        <div class="ses-row-main"><strong>${gameIcon(g.m)} ${edEsc(sesGameName(g.m))}</strong>
          <div class="ses-row-opts">
            <label class="ed-field"><span class="ed-lab">Domande</span><select class="g3-input" data-sesf="src" data-i="${i}">${src ? src.map(s => `<option value="${edEsc(s.v)}" ${s.v === (g.src || "") ? "selected" : ""}>${edEsc(s.label)}</option>`).join("") || `<option value="">(nessun file)</option>` : `<option>Carico…</option>`}</select></label>
            <div class="ses-src-actions">
              <button class="plain-button ed-small" type="button" data-ses="srcedit" data-i="${i}" ${src && src.some(s => s.v === (g.src || "")) ? "" : "disabled"}>✎ Modifica questo</button>
              <button class="plain-button ed-small" type="button" data-ses="srcnew" data-i="${i}">+ ${ED_SPECS[g.m]?.kind === "groups" ? "Nuovo (bozza)" : "Nuovo gruppo"}</button>
            </div>
            ${sesHasOrder(g.m) ? `<label class="ed-field ed-narrow"><span class="ed-lab">Ordine delle domande</span><select class="g3-input" data-sesf="order" data-i="${i}"><option value="file" ${g.order !== "random" ? "selected" : ""}>📄 Come nel file</option><option value="random" ${g.order === "random" ? "selected" : ""}>🔀 Casuale</option></select></label>` : ""}
            <label class="ed-field ed-narrow"><span class="ed-lab">A punti si gioca</span><select class="g3-input" data-sesf="teams" data-i="${i}"><option value="0" ${g.teams ? "" : "selected"}>👤 Da soli</option><option value="1" ${g.teams ? "selected" : ""}>👥 A squadre</option></select></label>
            ${g.teams ? `<label class="ed-field ed-narrow"><span class="ed-lab">Squadre</span><input class="g3-input" type="number" min="2" max="8" data-sesf="count" data-i="${i}" value="${Number(g.count) || 2}"></label>` : ""}
          </div></div>
        <div class="ed-card-actions">
          <button class="plain-button" type="button" data-ses="gmove" data-i="${i}" data-d="-1" ${i ? "" : "disabled"} aria-label="Sposta su">↑</button>
          <button class="plain-button" type="button" data-ses="gmove" data-i="${i}" data-d="1" ${i < e.games.length - 1 ? "" : "disabled"} aria-label="Sposta giù">↓</button>
          <button class="plain-button ed-del" type="button" data-ses="gdel" data-i="${i}" aria-label="Togli">🗑</button></div>
      </div>`;
  }).join("");
  return `<h2 class="ed-title">✎ ${e.path ? "Modifica la sessione" : "Nuova sessione"}</h2>
    <div class="ed-header"><label class="ed-field ed-wide"><span class="ed-lab">Nome della sessione</span><input class="g3-input" type="text" id="ses-name" value="${edEsc(e.name)}" placeholder="Sessione di sabato" autocomplete="off"></label></div>
    <p class="ed-help">I giochi della sessione, nell'ordine in cui compaiono (durante la sessione si giocano in qualunque ordine). Per ognuno scegli le domande. «Da soli / A squadre» vale quando la sessione si gioca a punti: le squadre si compongono prima di ogni gioco.</p>
    <div class="ed-cards">${rows || `<div class="ed-empty">Ancora nessun gioco: aggiungine uno qui sotto.</div>`}</div>
    <div class="ses-addbox">
      <label class="ed-field"><span class="ed-lab">Gioco da aggiungere</span><select class="g3-input ses-add" id="ses-add">${[...ED_ORDER].sort((a, b) => sesGameName(a).localeCompare(sesGameName(b), "it", {numeric: true})).map(m => `<option value="${m}">${gameIcon(m)} ${edEsc(sesGameName(m))}</option>`).join("")}</select></label>
      <button class="plain-button" type="button" data-ses="gadd">+ Aggiungi alla sessione</button>
    </div>
    <div class="ed-toolbar ses-savebar">
      <span class="ed-spacer"></span>
      <button class="plain-button" type="button" data-ses="cancel">✕ Annulla le modifiche</button>
      <button class="plain-button confirm" type="button" data-ses="save">💾 Salva la sessione</button>
    </div>`;
}

const sesSeg = (act, on, opts) => opts.map(([v, label]) => `<button class="plain-button ${on === v ? "is-on" : ""}" type="button" data-ses="${act}" data-v="${v}">${label}</button>`).join("");

function sesStartHtml() {
  const st = ses.start;
  return `<div class="pick-src"><div class="pick-card">
      <div class="pick-head"><span class="pick-eyebrow">Sessione</span><h2>${edEsc(st.name)}</h2></div>
      <div class="order-pick"><span>Si gioca a punti?</span>${sesSeg("spoints", st.points ? "1" : "0", [["1", "🏆 Sì, con la classifica"], ["0", "🎈 No, solo per giocare"]])}</div>
      ${st.points ? `<h3 class="pick-sub">Quanti giocatori?</h3>
        <div class="g3-count">
          <button class="g3-round" type="button" data-ses="scount" data-d="-1" aria-label="Meno">−</button>
          <output class="jp-count-value">${st.count}</output>
          <button class="g3-round" type="button" data-ses="scount" data-d="1" aria-label="Più">+</button>
        </div>
        <div class="g3-names">${Array.from({length: st.count}, (_, i) => `<label>Giocatore ${i + 1}<input class="g3-input" type="text" data-sesname="${i}" value="${edEsc(st.names[i] || "")}" placeholder="Giocatore ${i + 1}" autocomplete="off" ${i ? "" : "data-focus"}></label>`).join("")}</div>` : ""}
      <div class="g3-setup-actions">
        <button class="plain-button" type="button" data-ses="home">← Sessioni</button>
        <button class="nav-button nav-button--next" type="button" data-ses="begin">Inizia la sessione →</button></div>
    </div></div>`;
}

// Classifica della sessione.
function sesRankList() {
  if (!sesRun?.points) return [];
  return sesRun.players.map(name => ({name, score: sesRun.totals[name] || 0}));
}

function sesBarHtml() {
  const r = sesRun, list = sesRankList().sort((a, b) => b.score - a.score);
  const pos = p => 1 + list.filter(o => o.score > p.score).length;
  const started = list.some(p => p.score), medal = p => !started ? "" : p.score > 0 && pos(p) <= 3 ? ["🥇", "🥈", "🥉"][pos(p) - 1] : pos(p) + ".";
  const back = sesBack && r.games[sesBack.gi] ? `<button class="plain-button" type="button" data-ses="backgame">↩ Riprendi ${edEsc(sesGameName(r.games[sesBack.gi].m))}</button>` : "";
  return `<div class="ses-bar">
      <span class="ses-bar-title">🎉 ${edEsc(r.name)}</span>
      ${r.points ? `<div class="ses-chips">${list.map(p => `<span class="ses-chip ${pos(p) === 1 && p.score > 0 ? "is-first" : ""}">${medal(p)} ${edEsc(p.name)} <b>${p.score}</b></span>`).join("")}</div>` : `<span class="ses-bar-sub">si gioca senza punti</span>`}
      <span class="ses-bar-actions">${back}<button class="plain-button" type="button" data-ses="finish">🏁 Fine sessione</button></span>
    </div>`;
}

function sesTilesHtml() {
  const r = sesRun;
  const desc = m => (menuGames.find(g => g.m === m) || DEFAULT_GAMES.find(g => g.m === m))?.desc || "";
  const resume = r.games.map((g, i) => fruResumeHtml(g.m, sesTag(i), `data-ses="resumegame" data-i="${i}"`)).join("");
  return `${sesBarHtml()}
    ${resume ? `<div class="ses-resume">${resume}</div>` : ""}
    <div class="tiles ${r.games.length > 8 ? "tiles--many" : ""}" style="--tile-cols: ${Math.min(4, Math.max(1, r.games.length))}">
      ${r.games.map((g, i) => `<button class="tile tile--active ${r.played[i] ? "is-played" : ""}" data-ses="pick" data-i="${i}" type="button">
        ${r.played[i] ? `<span class="ses-done">✔ ${r.played[i] > 1 ? "Giocato " + r.played[i] + " volte" : "Giocato"}</span>` : ""}
        <span class="tile-icon" aria-hidden="true">${gameIcon(g.m)}</span>
        <h2>${edEsc(sesGameName(g.m))}</h2>
        <p>${edEsc(desc(g.m))}</p>
        <span class="ses-src">📚 ${edEsc(sesSrcLabel(g))}${sesHasOrder(g.m) && g.order === "random" ? " · 🔀" : ""}</span>
        <span class="tile-bottom">${r.played[i] ? "Gioca ancora ↗" : "Avvia partita ↗"}</span>
      </button>`).join("")}
    </div>`;
}

function sesRunHtml() {
  const r = sesRun, g = r.games[r.cur];
  if (r.phase === "end") {
    return `<div class="pick-src"><div class="pick-card">
        <div class="pick-head"><span class="pick-eyebrow">${edEsc(r.name)}</span><h2>🏁 Fine sessione!</h2></div>
        ${r.points ? rankHtml(sesRankList()) : `<p class="ses-help">${r.played.filter(Boolean).length} giochi fatti. Alla prossima!</p>`}
        ${r.history.length ? `<details class="ses-history"><summary>Punti gioco per gioco</summary>${r.history.map(h => `<p><b>${edEsc(sesGameName(r.games[h.gi].m))}</b>: ${h.rows.map(x => `${edEsc(x.name)} ${x.score}`).join(" · ")}</p>`).join("")}</details>` : ""}
        <div class="g3-setup-actions">
          <button class="plain-button" type="button" data-ses="unfinish">← Torna ai giochi</button>
          <button class="nav-button" type="button" data-ses="close">Chiudi la sessione</button></div>
      </div></div>`;
  }
  if (r.phase === "result" && g) {
    return `<div class="pick-src"><div class="pick-card">
        <div class="pick-head"><span class="pick-eyebrow">Punti di</span><h2>${gameIcon(g.m)} ${edEsc(sesGameName(g.m))}</h2></div>
        <p class="ses-help">${r.captured ? "Ecco i punti fatti nel gioco: correggili se serve." : "Questo gioco non tiene i punti: scrivili tu."}${r.teamMode ? " I punti di una squadra vanno a ognuno dei suoi giocatori." : ""}</p>
        <div class="ses-result">${r.result.map((x, i) => `<div class="ses-result-row">
            <span><strong>${edEsc(x.name)}</strong>${r.teamMode ? `<small>${edEsc(x.members.join(", ") || "nessun giocatore")}</small>` : ""}</span>
            <button class="g3-round" type="button" data-ses="rstep" data-i="${i}" data-d="-1" aria-label="Meno">−</button>
            <input class="g3-input" type="number" data-sesscore="${i}" value="${x.score}">
            <button class="g3-round" type="button" data-ses="rstep" data-i="${i}" data-d="1" aria-label="Più">+</button>
          </div>`).join("")}</div>
        <div class="g3-setup-actions">
          ${sesBack?.gi === r.cur ? `<button class="plain-button" type="button" data-ses="backgame">↩ Torna al gioco</button>` : ""}
          <button class="plain-button" type="button" data-ses="nocount">Non contare</button>
          <button class="nav-button nav-button--next" type="button" data-ses="commit">Aggiungi alla classifica →</button></div>
      </div></div>`;
  }
  if (r.phase === "prep" && g) {
    const teams = r.teamMode;
    return `<div class="pick-src"><div class="pick-card">
        <div class="pick-head"><span class="pick-eyebrow">Si gioca a</span><h2>${gameIcon(g.m)} ${edEsc(sesGameName(g.m))}</h2></div>
        <p class="ses-help">📚 ${edEsc(sesSrcLabel(g))}</p>
        ${sesHasOrder(g.m) ? `<div class="order-pick"><span>Ordine delle domande:</span>${sesSeg("porder", g.order === "random" ? "random" : "file", [["file", "📄 Come nel file"], ["random", "🔀 Casuale"]])}</div>` : ""}
        <div class="order-pick"><span>Si gioca:</span>${sesSeg("tmode", teams ? "1" : "0", [["0", "👤 Da soli"], ["1", "👥 A squadre"]])}</div>
        ${teams ? sesTeamsHtml() : ""}
        <div class="g3-setup-actions">
          <button class="plain-button" type="button" data-ses="tiles">← Torna ai giochi</button>
          <button class="nav-button nav-button--next" type="button" data-ses="play" data-focus>Inizia →</button></div>
        <p class="ses-help">Finita la partita, «← Sessione» (o Esc) riporta qui per segnare i punti.</p>
      </div></div>`;
  }
  return sesTilesHtml();
}

function sesTeamsHtml() {
  const r = sesRun, n = r.teamCount;
  const name = t => r.teamNames[t] || "Squadra " + (t + 1);
  return `<div class="ses-teams">
      <h3 class="pick-sub">Quante squadre?</h3>
      <div class="ses-teams-head">
        <button class="g3-round" type="button" data-ses="tcount" data-d="-1" aria-label="Meno">−</button><output class="jp-count-value">${n}</output>
        <button class="g3-round" type="button" data-ses="tcount" data-d="1" aria-label="Più">+</button>
        <button class="plain-button" type="button" data-ses="tshuffle">🎲 Squadre a caso</button></div>
      <div class="ses-team-grid">${Array.from({length: n}, (_, t) => `<div class="ses-team">
          <input class="g3-input" type="text" data-sesteam="${t}" value="${edEsc(r.teamNames[t] || "")}" placeholder="${edEsc(name(t))}" autocomplete="off" aria-label="Nome della squadra ${t + 1}">
          <div class="ses-members">${r.players.filter(p => r.assign[p] === t).map(p => `<button type="button" class="ses-member" data-ses="tmove" data-p="${edEsc(p)}" title="Sposta nella squadra dopo">${edEsc(p)}</button>`).join("") || "<small>nessuno</small>"}</div>
        </div>`).join("")}</div>
      <p class="ses-help">Clic su un nome per spostarlo nella squadra dopo.</p>
    </div>`;
}

/* ---------- La sessione in corso ---------- */
// Prima di un gioco: da soli o a squadre come scelto nella sessione (la composizione delle squadre resta).
function sesPrepareGame() {
  const r = sesRun, g = r.games[r.cur];
  if (!g) return;
  r.teamMode = !!g.teams;
  r.teamCount = Math.max(2, Math.min(8, Number(g.count) || r.teamCount || 2));
  sesFixAssign();
}
function sesFixAssign() {
  const r = sesRun;
  r.players.forEach((p, i) => { if (!(r.assign[p] >= 0 && r.assign[p] < r.teamCount)) r.assign[p] = i % r.teamCount; });
}
function sesUnits() {
  const r = sesRun;
  if (!r.points) return [];
  if (!r.teamMode) return r.players.map(p => ({name: p, members: [p]}));
  return Array.from({length: r.teamCount}, (_, t) => ({name: r.teamNames[t] || "Squadra " + (t + 1), members: r.players.filter(p => r.assign[p] === t)}));
}
function sesToTiles() {
  const r = sesRun;
  r.phase = "tiles"; r.cur = null;
  sesSaveRun();
}

// I giocatori (o le squadre) della sessione entrano già scritti nel gioco.
function sesPrime(m, names) {
  if (m === 3) g3Players = [...names];
  if (m === 4) jpTeams = names.map(n => ({name: n, score: 0}));
  if (hasPlayers(m)) { brSwitchKind(m); brSetup.teams = !!sesRun?.games[sesRun.cur]?.teams; brPlayers = names.map(n => ({name: n, score: 0})); brSetup.count = names.length; brSetup.names = [...names]; }
}

async function sesLaunch() {
  sesPlaying = true;
  const r = sesRun, g = r.games[r.cur], m = g.m;
  const names = r.points ? r.units.map(u => u.name) : null;
  const full = g.src ? dataRoot() + "/" + g.src : "";
  area = "play"; menuPick = null; errorMessage = ""; step = -1;
  if (sesHasOrder(m)) setQuizOrder(m, g.order === "random" ? "random" : "file");
  try {
    if (names) sesPrime(m, names);
    if (SINGLE_FILE_GAMES.includes(m)) await openGame(m, full || dataRoot() + "/" + QUIZ_FILES[m]);
    else {
      const how = {4: [loadJpList, () => jpFiles, jpChooseFile], 12: [loadLgList, () => lgFiles, lgChooseFile], 13: [loadPpList, () => ppFiles, ppChooseFile], 14: [loadTvList, () => tvFiles, tvChooseFile]}[m];
      await how[0]();
      const i = how[1]().findIndex(f => f.path === full);
      if (i < 0) throw new Error("non trovo il file «" + g.src + "»: forse è stato spostato o rinominato. Modifica la sessione.");
      if (m === 4) jpScreen = "list"; else if (m === 12) lgScreen = "list"; else if (m === 13) ppScreen = "list"; else tvScreen = "list";
      await startGame(m);          // con l'animazione del logo, come dal menù
      if (names) sesPrime(m, names);
      await how[2](i);
      if (m === 4 && names) { jpSetup.count = names.length; jpSetup.names = [...names]; renderFull(1, false); }
    }
  } catch (e) { errorMessage = e?.message || String(e); }
  // Qualcosa non va (file mancante...): si torna alla sessione con l'errore.
  if (errorMessage || (!launching && step < 0)) {
    ses.err = sesGameName(m) + ": " + (errorMessage || "non è stato possibile avviare il gioco.");
    errorMessage = "";
    r.phase = r.points ? "prep" : "tiles";
    sesSaveRun();
    area = "session"; ses.view = "run"; step = -1; menuPick = null;
    renderFull(-1, false);
  }
}

// I punti fatti nel gioco appena giocato.
function sesCapture(m) {
  try {
    if (m === 4) return jpTeams.map(t => ({name: t.name, score: Number(t.score) || 0}));
    if (m === 3) return g3Players.map((n, i) => ({name: n, score: Number(g3Scores[i]) || 0}));
    if (hasPlayers(m)) return brPlayers.map(p => ({name: p.name, score: Number(p.score) || 0}));
  } catch {}
  return null;
}

// "← Menù" o Esc durante un gioco della sessione: si torna alla sessione (a punti: a segnare i punti).
function sesMenu() {
  if (!sesRun || sesRun.phase !== "playing" || area !== "play") return false;
  const r = sesRun, g = r.games[r.cur];
  sesBack = {gi: r.cur, step, mode};
  fruSaveGame(); sesPlaying = false;
  if (r.points) {
    const cap = sesCapture(g.m);
    r.captured = !!cap?.length;
    r.result = r.units.map((u, i) => {
      const c = cap ? (cap.find(x => edKey(x.name) === edKey(u.name)) || cap[i]) : null;
      return {name: u.name, members: u.members, score: c ? c.score : 0};
    });
    r.phase = "result";
  } else {
    r.played[r.cur] = (r.played[r.cur] || 0) + 1;
    sesDropSave(r.cur);
    sesToTiles();
  }
  sesSaveRun();
  area = "session"; ses.view = "run"; step = -1; menuPick = null; errorMessage = "";
  renderFull(-1);
  return true;
}
window.sesMenu = sesMenu;
// Si sta giocando un gioco della sessione: «← Menù» riporta alla sessione.
function sesInGame() { return !!sesRun && sesRun.phase === "playing" && area === "play"; }
// Partita salvata di un gioco della sessione (index.html, fruSaveGame): chiave a parte, si riprende solo da qui.
const sesTag = i => "ses:" + edKey(sesRun?.name || "") + ":" + i + ":";
// sesPlaying: il gioco a schermo è partito dalla sessione (non basta la fase: riaprendo l'app si può andare nel menù).
let sesPlaying = false;
window.sesSaveTag = () => sesInGame() && sesPlaying ? sesTag(sesRun.cur) : "";
window.sesSaveExtra = () => sesInGame() && sesPlaying ? {units: sesRun.units} : null;
const sesDropSave = i => fruDropGame(sesRun.games[i].m, sesTag(i));

/* ---------- Azioni ---------- */
function sesRender() {
  if (area !== "session") return;
  const name = activeView?.querySelector("#ses-name");
  if (name && ses.edit) ses.edit.name = name.value;   // il nome scritto non si perde ridisegnando
  renderFull(1, false);
}

function sesReadStartNames() {
  activeView?.querySelectorAll("[data-sesname]").forEach(i => { ses.start.names[Number(i.dataset.sesname)] = i.value; });
}

async function sesAction(act, ds, el) {
  const r = sesRun;
  try {
    switch (act) {
      case "open": area = "session"; step = -1; ses.err = ""; ses.msg = ""; sesLoadRun(); if (sesRun && !Array.isArray(sesRun.played)) sesRun = null; ses.view = "home"; ses.ask = null; renderFull(1); await sesLoadList(); if (sesRun) for (const m of new Set(sesRun.games.map(g => g.m))) await sesSources(m); sesRender(); break;
      case "landing": area = "play"; step = -1; menuPick = null; renderFull(-1); break;
      case "home": ses.view = "home"; ses.err = ""; ses.msg = ""; ses.ask = null; await sesLoadList(); sesRender(); break;
      case "askno": ses.ask = null; sesRender(); break;
      case "noteclose": ses.err = ""; ses.msg = ""; sesRender(); break;
      case "presenter": prOpen(); break;
      case "new": ses.edit = {name: "", games: [], path: null}; ses.view = "edit"; sesRender(); break;
      case "edit": {
        const s = ses.list[Number(ds.i)];
        ses.edit = {name: s.name, games: edClone(s.games), path: s.path};
        ses.view = "edit"; sesRender();
        for (const m of new Set(s.games.map(g => g.m))) await sesSources(m);
        sesRender();
        break;
      }
      case "del": {
        const s = ses.list[Number(ds.i)];
        if (!s || !await fruConfirm(`Eliminare la sessione «${s.name}»? (Resta una copia di sicurezza in _backup.)`)) break;
        await edDelete(s.path);
        ses.msg = `Sessione «${s.name}» eliminata.`;
        await sesLoadList(); sesRender();
        break;
      }
      case "cancel": if (!await fruConfirm("Uscire senza salvare? Le modifiche alla sessione si perdono.")) break; ses.view = "home"; ses.err = ""; ses.msg = ""; await sesLoadList(); sesRender(); break;
      // Dal modulo si va nell'editor a modificare il file scelto o a crearne uno nuovo; «← Sessione» riporta qui.
      case "srcedit": case "srcnew": {
        const e = ses.edit, i = Number(ds.i), g = e.games[i];
        e.name = activeView.querySelector("#ses-name")?.value ?? e.name;
        const before = (ses.sources[g.m] || []).map(s => s.v);
        await edOpenForSession(g.m, act === "srcnew" ? null : g.src || "", async () => {
          area = "session"; ses.view = "edit"; ses.err = ""; ses.msg = ""; step = -1;
          renderFull(-1);
          ses.sources = {};
          for (const m of new Set(e.games.map(x => x.m))) await sesSources(m);
          // Un file appena creato viene scelto subito.
          const added = act === "srcnew" ? ses.sources[g.m].find(s => s.v && !before.includes(s.v)) : null;
          if (added && e.games[i] === g) g.src = added.v;
          sesRender();
        });
        break;
      }
      case "gadd": {
        const m = Number(activeView.querySelector("#ses-add").value);
        const src = await sesSources(m);
        ses.edit.games.push({m, src: SES_FILE_GAMES.includes(m) ? src[0]?.v || "" : "", order: "file", teams: sesTeamDefault(m), count: 2});
        sesRender();
        break;
      }
      case "gmove": { const g = ses.edit.games, i = Number(ds.i), j = i + Number(ds.d); if (j >= 0 && j < g.length) { [g[i], g[j]] = [g[j], g[i]]; sesRender(); } break; }
      case "gdel": ses.edit.games.splice(Number(ds.i), 1); sesRender(); break;
      case "save": {
        const e = ses.edit, name = (activeView.querySelector("#ses-name")?.value || "").trim();
        if (!name) throw new Error("Scrivi il nome della sessione.");
        if (!e.games.length) throw new Error("Aggiungi almeno un gioco.");
        const bad = e.games.find(g => SES_FILE_GAMES.includes(g.m) && !g.src);
        if (bad) throw new Error(`${sesGameName(bad.m)}: scegli quale file giocare.`);
        const file = edFileName(name), path = SES_DIR() + "/" + file + ".json";
        if (path !== e.path && ses.list.some(s => s.path.toLowerCase() === path.toLowerCase()) && !await fruConfirm(`C'è già una sessione «${fileShow(file)}». Sostituirla?`)) break;
        await edWrite(path, JSON.stringify({name, games: e.games}, null, 1));
        if (e.path && e.path.toLowerCase() !== path.toLowerCase()) await edDelete(e.path);
        ses.msg = `Sessione «${name}» salvata.`;
        ses.view = "home"; ses.err = "";
        await sesLoadList(); sesRender();
        break;
      }
      case "startpick": {
        const s = ses.list[Number(ds.i)];
        // Avviando quella in corso si chiede se continuarla; «Ricomincia da capo» la chiude e riparte.
        if (sesRun && edKey(sesRun.name) === edKey(s.name)) {
          if (!ds.fresh) { ses.ask = Number(ds.i); ses.err = ""; ses.msg = ""; sesRender(); break; }
          if (sesRun.points && sesRun.phase !== "end" && !await fruConfirm(`Ricominciare «${s.name}» da capo? La classifica di adesso si perde.`)) break;
          sesRun = null; sesBack = null; sesSaveRun(); ses.ask = null;
        }
        if (sesRun && !await fruConfirm(`C'è già la sessione «${sesRun.name}» in corso. Chiuderla e iniziare questa?`)) break;
        const prev = sesRun?.players || [];
        ses.start = {name: s.name, games: edClone(s.games), points: true, count: Math.max(2, prev.length || 4), names: [...prev]};
        ses.view = "start"; ses.err = ""; ses.msg = "";
        sesRender();
        for (const m of new Set(s.games.map(g => g.m))) await sesSources(m);
        break;
      }
      case "spoints": sesReadStartNames(); ses.start.points = ds.v === "1"; sesRender(); break;
      case "scount": sesReadStartNames(); ses.start.count = Math.max(2, Math.min(20, ses.start.count + Number(ds.d))); sesRender(); break;
      case "begin": {
        const st = ses.start;
        sesReadStartNames();
        const players = [];
        if (st.points) for (let i = 0; i < st.count; i++) {
          let n = (st.names[i] || "").trim() || "Giocatore " + (i + 1), k = 2;
          const base = n;
          while (players.some(p => edKey(p) === edKey(n))) n = base + " " + k++;
          players.push(n);
        }
        sesRun = {name: st.name, games: st.games, points: st.points, players, totals: Object.fromEntries(players.map(p => [p, 0])),
          cur: null, phase: "tiles", played: st.games.map(() => 0), assign: {}, teamNames: [], teamMode: false, teamCount: 2, units: [], result: [], history: []};
        sesBack = null;
        sesSaveRun();
        ses.view = "run"; ses.start = null; ses.msg = ""; ses.err = "";
        sesRender();
        break;
      }
      case "resume": ses.view = "run"; ses.ask = null; ses.err = ""; ses.msg = ""; for (const m of new Set(r.games.map(g => g.m))) await sesSources(m); sesRender(); break;
      case "close":
        if (!r || !await fruConfirm(`Chiudere la sessione «${r.name}»?${r.points && r.phase !== "end" ? " La classifica della sessione si perde." : ""}`)) break;
        sesRun = null; sesBack = null; sesSaveRun(); ses.view = "home"; await sesLoadList(); sesRender();
        break;
      case "tiles": ses.err = ""; sesToTiles(); sesRender(); break;
      case "resumegame": {
        const i = Number(ds.i), x = fruSavedGame(r.games[i].m, sesTag(i));
        if (!x) break;
        r.cur = i; r.phase = "playing"; ses.err = ""; ses.msg = ""; sesBack = null;
        if (x.ses?.units) r.units = x.ses.units;
        sesSaveRun();
        sesPlaying = true;
        fruResumeGame(r.games[i].m, sesTag(i));
        break;
      }
      case "pick": {
        r.cur = Number(ds.i); ses.err = ""; ses.msg = "";
        sesDropSave(r.cur);
        if (r.points) { sesPrepareGame(); r.phase = "prep"; sesSaveRun(); sesRender(); break; }
        r.units = []; r.phase = "playing"; sesBack = null; sesSaveRun();
        await sesLaunch();
        break;
      }
      case "porder": r.games[r.cur].order = ds.v; sesSaveRun(); sesRender(); break;
      case "tmode": r.teamMode = ds.v === "1"; sesFixAssign(); sesSaveRun(); sesRender(); break;
      case "tcount": r.teamCount = Math.max(2, Math.min(8, r.teamCount + Number(ds.d))); for (const p of r.players) if (r.assign[p] >= r.teamCount) r.assign[p] = r.teamCount - 1; sesSaveRun(); sesRender(); break;
      case "tshuffle": shuffleList([...r.players]).forEach((p, i) => { r.assign[p] = i % r.teamCount; }); sesSaveRun(); sesRender(); break;
      case "tmove": r.assign[ds.p] = ((r.assign[ds.p] || 0) + 1) % r.teamCount; sesSaveRun(); sesRender(); break;
      case "play": {
        r.units = sesUnits();
        if (r.points && r.teamMode && r.units.some(u => !u.members.length)) throw new Error("Ogni squadra deve avere almeno un giocatore.");
        r.phase = "playing"; ses.err = ""; ses.msg = ""; sesBack = null;
        sesSaveRun();
        await sesLaunch();
        break;
      }
      case "finish": if (await fruConfirm("Finire la sessione e vedere la classifica finale?")) { r.phase = "end"; r.cur = null; ses.msg = ""; ses.err = ""; sesSaveRun(); sesRender(); } break;
      case "unfinish": ses.msg = ""; sesToTiles(); sesRender(); break;
      case "rstep": { const inp = activeView.querySelector(`[data-sesscore="${ds.i}"]`); inp.value = (Number(inp.value) || 0) + Number(ds.d); r.result[Number(ds.i)].score = Number(inp.value); sesSaveRun(); break; }
      case "commit": {
        sesDropSave(r.cur);
        activeView.querySelectorAll("[data-sesscore]").forEach(i => { r.result[Number(i.dataset.sesscore)].score = Number(i.value) || 0; });
        for (const x of r.result) for (const p of x.members) r.totals[p] = (r.totals[p] || 0) + x.score;
        r.history.push({gi: r.cur, rows: r.result.map(x => ({name: x.name, score: x.score}))});
        r.played[r.cur] = (r.played[r.cur] || 0) + 1;
        sesBack = null;
        ses.msg = "Punti aggiunti alla classifica.";
        sesToTiles(); sesRender();
        break;
      }
      case "nocount": sesDropSave(r.cur); r.played[r.cur] = (r.played[r.cur] || 0) + 1; sesBack = null; sesToTiles(); sesRender(); break;
      case "backgame": {
        if (!sesBack) break;
        const b = sesBack;
        // Senza punti la partita era già segnata come giocata: si toglie, si sta ancora giocando.
        if (!r.points && r.played[b.gi]) r.played[b.gi]--;
        r.cur = b.gi; r.phase = "playing"; sesSaveRun();
        area = "play"; mode = b.mode; step = b.step; sesBack = null; ses.msg = "";
        sesPlaying = true;
        renderFull(1);
        break;
      }
    }
  } catch (e) { ses.err = e?.message || String(e); sesRender(); }
}

document.addEventListener("click", event => {
  const b = event.target.closest("[data-ses]");
  if (!b || b.disabled) return;
  event.preventDefault();
  sesAction(b.dataset.ses, b.dataset, b);
});
document.addEventListener("change", event => {
  const t = event.target;
  if (typeof area === "undefined" || area !== "session") return;
  if (t.matches("[data-sesf]") && ses.edit) {
    const g = ses.edit.games[Number(t.dataset.i)], f = t.dataset.sesf;
    if (f === "teams") { g.teams = t.value === "1"; sesRender(); }
    else if (f === "count") g.count = Math.max(2, Math.min(8, Number(t.value) || 2));
    else g[f] = t.value;
  }
  if (t.matches("[data-sesteam]") && sesRun) { sesRun.teamNames[Number(t.dataset.sesteam)] = t.value.trim(); sesSaveRun(); sesRender(); }
});
// Invio nei nomi dei giocatori: campo dopo, dall'ultimo si inizia.
document.addEventListener("keydown", event => {
  const t = event.target;
  if (event.key !== "Enter" || typeof area === "undefined" || area !== "session" || !t.matches?.("[data-sesname]")) return;
  event.preventDefault();
  const all = [...activeView.querySelectorAll("[data-sesname]")], next = all[all.indexOf(t) + 1];
  if (next) { next.focus(); next.select(); } else sesAction("begin", {});
});

/* ---------- Schermo del presentatore ---------- */
const prChan = "BroadcastChannel" in window ? new BroadcastChannel("frugames-presentatore") : null;
let prLast = "", prAlive = 0;   // prAlive: ultimo segnale dalla finestra del presentatore
const prOpen = () => window.open("presentatore.html", "frugames-presentatore", "width=600,height=860");
const prText = html => { const d = document.createElement("div"); d.innerHTML = String(html || "").replace(/<br\s*\/?>/gi, "\n"); return (d.textContent || "").replace(/[ \t]+/g, " ").trim(); };

// Cosa vede il presentatore: domanda, risposta e dettagli del gioco in corso.
function prInfo() {
  const info = {game: "", head: "", q: "", a: "", list: [], note: "", rank: sesRankList(), serata: sesRun ? sesRun.name : ""};
  if (area === "session") return {...info, game: "🎉 Sessione", note: sesRun ? ({result: "Si segnano i punti del gioco", end: "Sessione finita", prep: "Si prepara: " + sesGameName(sesRun.games[sesRun.cur]?.m)}[sesRun.phase] || "Si sceglie il prossimo gioco") : "Scelta della sessione"};
  if (area !== "play" || step < 0) return {...info, game: "Frugames", note: "Nessun gioco in corso"};
  info.game = gameTitle(mode);
  const end = {...info, note: "Fine partita"};
  switch (mode) {
    case 1: {
      const i = Math.floor(step / 5), p = people[i];
      return p ? {...info, head: `Personaggio ${i + 1} di ${people.length} · ${step % 5 === 4 ? "rivelato" : "mandata " + (step % 5 + 1)}`, a: p.name} : end;
    }
    case 2: {
      const q = scossa[step];
      return q ? {...info, head: `${q.category} · ${step + 1} di ${scossa.length}`, q: q.question, list: q.options.map(o => `${o.wrong ? "⚡ NO" : "+" + o.points} · ${o.name}${o.stat ? " (" + o.stat + ")" : ""}`)} : end;
    }
    case 3: { const q = g3Qs[step]; return q ? {...info, head: `Domanda ${step + 1} di ${g3Qs.length}`, q: q.question, a: q.answerText} : end; }
    case 4: {
      if (!jp || jpScreen !== "board") return {...info, note: "Scelta del tabellone e delle squadre"};
      if (!jpOpen) return {...info, head: jp.title, note: "Tabellone: si sceglie una casella"};
      const c = jp.cats[jpOpen.c], it = c?.items[jpOpen.r];
      const sub = it && jpSubOf(it);
      return it ? {...info, head: `${c.name} · ${it.points}${sub ? " — " + sub : ""}`, q: prText(it.q), a: prText(it.a)} : info;
    }
    case 5: case 6: {
      if (brInSetup) return {...info, note: "Scelta dei giocatori"};
      const it = brItems()[step];
      return it ? {...info, head: `${it.cat ? it.cat + " · " : ""}${step + 1} di ${brItems().length}`, a: it.title, list: it.clues.map(c => (mode === 5 ? c.n + ") " : "") + c.text)} : end;
    }
    case 7: {
      if (brInSetup) return {...info, note: "Scelta dei giocatori"};
      if (!brCur) return {...info, note: `Turno di ${brPlayers[brTurn]?.name || "?"}: sceglie la categoria`};
      const cat = brItems()[brCur.c], idx = k => brCur.seq ? brCur.seq[k] : k, q = cat?.qs[idx(brCur.q)];
      const next = [1, 2, 3].map(k => cat?.qs[idx(brCur.q + k)]).filter(Boolean).map(x => `Poi: ${x.q} → ${x.a}`);
      return {...info, head: `${cat?.name} · domanda ${brCur.q + 1} · turno di ${brPlayers[brTurn]?.name || "?"}`, q: q?.q || "", a: q?.a || "", list: brCur.phase === "play" ? next : []};
    }
    case 8: {
      if (brInSetup) return {...info, note: "Scelta dei giocatori"};
      if (!ssCur) return {...info, note: "Si sceglie l'argomento"};
      const c = ssData[ssCur.c];
      return {...info, head: c?.name || "", list: (c?.rows || []).slice(0, brPlayers.length).map((t, i) => `${brPlayers[i]?.name || "Giocatore " + (i + 1)}: ${t}`)};
    }
    case 9: { const it = tkData[step]; return it ? {...info, head: `${step + 1} di ${tkData.length}`, q: it.name, a: it.kind === "A" ? "💊 Farmaco" : "🧝 Personaggio di Tolkien", note: it.desc} : end; }
    case 10: { const it = rbData[step]; return it ? {...info, head: `Rebus ${step + 1} di ${rbData.length}`, a: it.solution} : end; }
    case 11: {
      if (brInSetup) return {...info, note: "Scelta dei giocatori"};
      const it = brItems()[step];
      return it ? {...info, head: `${step + 1} di ${brItems().length}`, q: it.q, list: it.items.map((x, i) => `${i + 1}° ${x.name}${x.value ? " — " + x.value : ""}`)} : end;
    }
    case 12: {
      if (!lg || lgScreen !== "play" || !lgState) return {...info, note: "Scelta del puzzle"};
      const cell = lgState.sel && lg.cells[lgState.sel];
      return {...info, head: lg.title, q: lgState.sel ? "Cella " + lgState.sel : "", a: cell?.name || "", note: cell ? cell.clue : "Seleziona una cella per vedere la risposta"};
    }
    case 13: {
      if (!pp || ppScreen !== "play" || !ppState) return {...info, note: "Scelta della ruota"};
      const l = pp.letters[ppState.cur];
      return l ? {...info, head: `${pp.title} · ${l.contains ? "contiene la" : "inizia con la"} ${l.L}`, q: l.def, a: l.ans} : info;
    }
    case 14: {
      if (!tv || tvScreen !== "play") return {...info, note: "Scelta del quiz"};
      if (brInSetup) return {...info, note: "Scelta delle squadre"};
      const q = tv.qs[step];
      return q ? {...info, head: `${tv.title} · ${step + 1} di ${tv.qs.length}`, q: q.q, a: q.opts.filter(o => o.ok).map(o => o.text).join(" / "), list: q.opts.map((o, i) => `${"ABCDEFGH"[i]}) ${o.text}${o.ok ? "  ✔" : ""}`)} : end;
    }
    case 15: {
      if (brInSetup) return {...info, note: "Scelta delle squadre"};
      const q = atQs()[atCur];
      return q ? {...info, head: `Turno di ${brPlayers[brTurn]?.name || "?"}`, q: q.q, a: q.a} : end;
    }
  }
  return info;
}

if (prChan) {
  setInterval(() => {
    if (Date.now() - prAlive > 6000) return;   // nessun presentatore aperto: niente da preparare
    let s;
    try { s = JSON.stringify(prInfo()); } catch { s = JSON.stringify({game: "Frugames", note: "…"}); }
    if (s !== prLast) { prLast = s; prChan.postMessage(JSON.parse(s)); }
  }, 400);
  prChan.onmessage = e => {
    const d = e.data || {};
    if (d.cmd) prAlive = Date.now();
    if (d.cmd === "hello") prLast = "";
    // Comandi del presentatore: come premere il tasto nella finestra del gioco.
    if (d.cmd === "key" && typeof d.key === "string") document.body.dispatchEvent(new KeyboardEvent("keydown", {key: d.key, bubbles: true, cancelable: true}));
  };
}

/* ---------- Stile ---------- */
document.head.insertAdjacentHTML("beforeend", `<style>
  .ses-resume { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin: 0 0 14px; }
  .ses-resume .pick-resume { margin: 0; }
  .ses-running { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 16px; margin-bottom: 14px; border-radius: 14px; background: #1f9d5530; border: 1px solid #8ff0b7; }
  .ses-running > div { flex: 1; display: flex; flex-direction: column; }
  .ses-running small { opacity: .8; }
  .ses-live { margin-left: 8px; padding: 2px 8px; border-radius: 999px; font-size: .78em; background: #1f9d5540; border: 1px solid #8ff0b7; white-space: nowrap; }
  .ed-card:has(.ses-ask) { flex-wrap: wrap; }
  .ses-ask { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: #1f9d5530; border: 1px solid #8ff0b7; }
  .ses-ask strong { flex: 1 1 260px; }
  .ses-row { align-items: flex-start; }
  .ses-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .ses-row-opts { display: flex; flex-wrap: wrap; align-items: stretch; gap: 10px; }
  .ses-row-opts .ed-field { min-width: 150px; }
  .ses-row-opts .ed-field:first-child { flex: 1; min-width: 240px; }
  .ses-row-opts .ed-field.ed-narrow { flex: 0 0 auto; }
  .ses-add { width: auto; min-width: 220px; }
  .ses-src-actions { display: flex; flex-wrap: wrap; gap: 6px; flex-basis: 100%; margin-top: -4px; }
  .ses-addbox { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; padding: 12px; border: 1px dashed currentColor; border-radius: 12px; opacity: .95; }
  .ses-savebar { border-top: 1px solid #fff2; padding-top: 12px; }
  .ses-menu .pick-card { position: relative; }
  .ses-notes { width: min(100%, 900px); margin: -24px auto 0; }
  .ses-help { margin: 0; color: var(--muted); text-align: center; }
  .ses-bar { display: flex; align-items: center; gap: 12px 16px; flex-wrap: wrap; margin-top: -22px; padding: 10px 16px; border-radius: 18px; background: #00000033; border: 1px solid #8b66a955; }
  .ses-bar-title { font-weight: 900; font-size: 1.15rem; }
  .ses-bar-sub { color: var(--muted); font-weight: 700; }
  .ses-bar-actions { margin-left: auto; display: flex; gap: 8px; flex-wrap: wrap; }
  .ses-chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .ses-chip { padding: 4px 12px; border-radius: 999px; background: #ffffff14; border: 1px solid #8b66a9; font-weight: 700; font-size: .9rem; }
  .ses-chip b { margin-left: 4px; color: #ffe27a; }
  .ses-chip.is-first { background: #f6c61b; border-color: #ffe27a; color: #2a1a05; }
  .ses-chip.is-first b { color: inherit; }
  .tile { position: relative; }
  .tile .ses-src { color: #e7dcf0; font-size: .85rem; font-weight: 700; opacity: .85; }
  .tile.is-played { background: linear-gradient(150deg, #3f2a55, #241830 85%); }
  .tile.is-played h2, .tile.is-played p { opacity: .75; }
  .ses-done { position: absolute; bottom: 14px; right: 14px; padding: 3px 10px; border-radius: 999px; background: #1f9d55; color: #fff; font-size: .75rem; font-weight: 900; }
  .ses-teams { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 12px; }
  .ses-teams-head { display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; font-weight: 800; }
  .ses-team-grid { width: 100%; display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
  .ses-team { flex: 0 1 210px; display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 14px; background: #00000030; border: 1px solid #8b66a9; }
  .ses-members { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; min-height: 30px; }
  .ses-member { font: inherit; font-size: .9rem; font-weight: 700; color: #fff; padding: 4px 12px; border-radius: 999px; border: 1px solid #a680c4; background: #61358b; cursor: pointer; }
  .ses-member:hover { background: #75469f; border-color: #fff; }
  .ses-result { width: min(560px, 100%); display: flex; flex-direction: column; gap: 8px; }
  .ses-result-row { display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-radius: 14px; background: #ffffff0d; border: 1px solid #8b66a9; }
  .ses-result-row > span { flex: 1; display: flex; flex-direction: column; text-align: left; font-size: 1.1rem; }
  .ses-result-row small { opacity: .75; font-size: .8rem; }
  .ses-result-row input { width: 80px; text-align: center; font-size: 1.2rem; font-weight: 800; }
  .ses-result-row .g3-round { width: 40px; height: 40px; font-size: 1.3rem; }
  .ses-history { width: min(560px, 100%); text-align: left; color: var(--muted); }
  .ses-history summary { cursor: pointer; font-weight: 800; }
  .ses-menu .br-rank { margin: 0 auto; }
</style>`);
