/* Frugames come app (tablet):
   - schermo intero e schermo sempre acceso durante la sessione;
   - installazione sulla schermata Home (manifest.webmanifest + sw.js);
   - "📦 Trasferisci quiz": pacchetto con tutti i quiz, dal PC al tablet e ritorno.
   Sul PC (localhost) i quiz li legge e salva server.ps1; fuori dal PC li tiene sw.js nella memoria del tablet. */
(() => {
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  // Per provare sul PC la versione tablet: localStorage "frugames-prova-tablet" = "1".
  const TABLET = /^https?:$/.test(location.protocol) && (!LOCAL || localStorage.getItem("frugames-prova-tablet") === "1");
  window.FRU_TABLET = TABLET;
  const root = document.documentElement;

  /* ---------- Motore offline (solo fuori dal PC) ---------- */
  // Sul tablet i quiz si leggono e salvano solo quando il motore offline gestisce la pagina.
  const engineOn = () => !TABLET || !!navigator.serviceWorker?.controller;
  function swReady() {
    if (engineOn()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("il motore offline non è attivo. Apri Frugames dal suo indirizzo internet (non in navigazione privata) e riprova.")), 10000);
      navigator.serviceWorker?.addEventListener("controllerchange", () => { clearTimeout(timer); resolve(); }, {once: true});
    });
  }
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    if (TABLET) {
      // La prima volta la pagina non è ancora gestita dal motore: appena lo è, si ricarica una volta sola.
      if (!navigator.serviceWorker.controller) {
        navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), {once: true});
      }
      navigator.serviceWorker.register("sw.js").catch(error => console.warn("Frugames: motore offline non attivo", error));
      navigator.storage?.persist?.().catch(() => {});
    } else {
      navigator.serviceWorker.getRegistrations().then(list => list.forEach(r => r.unregister())).catch(() => {});
    }
  }

  /* ---------- Schermo sempre acceso ---------- */
  let wakeLock = null;
  async function keepAwake() {
    if (!("wakeLock" in navigator) || wakeLock || document.visibilityState !== "visible") return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch {}
  }
  keepAwake();
  document.addEventListener("visibilitychange", keepAwake);
  document.addEventListener("pointerdown", keepAwake, {passive: true});

  /* ---------- Schermo intero e installazione ---------- */
  const fsTarget = root;
  const canFs = !!(fsTarget.requestFullscreen || fsTarget.webkitRequestFullscreen);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  // Aperto dal programma per PC (Frugames.exe apre "/?pc=1"): finestra sua, schermo intero sì, "Installa" no.
  const PC_APP = new URLSearchParams(location.search).has("pc") || sessionStorage.getItem("frugames-pc") === "1";
  if (PC_APP) sessionStorage.setItem("frugames-pc", "1");
  const isApp = () => matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches || navigator.standalone === true;
  function syncClasses() {
    // Il pulsante serve dove l'app non è già a schermo intero da sola (tablet installato sì; PC installato no).
    root.classList.toggle("can-fs", canFs && (PC_APP || isFs() || !matchMedia("(display-mode: fullscreen)").matches));
    root.classList.toggle("is-fs", isFs());
    root.classList.toggle("is-app", isApp());
    root.classList.toggle("is-tablet-mode", TABLET);
  }
  syncClasses();
  document.addEventListener("fullscreenchange", syncClasses);
  document.addEventListener("webkitfullscreenchange", syncClasses);
  function toggleFullscreen() {
    try {
      if (isFs()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else {
        const r = (fsTarget.requestFullscreen || fsTarget.webkitRequestFullscreen).call(fsTarget, {navigationUI: "hide"});
        r?.catch?.(() => {});
      }
    } catch {}
  }
  let installEvent = null;
  addEventListener("beforeinstallprompt", event => { event.preventDefault(); if (PC_APP) return; installEvent = event; root.classList.add("can-install"); });
  addEventListener("appinstalled", () => { installEvent = null; root.classList.remove("can-install"); });
  async function install() {
    if (!installEvent) return;
    installEvent.prompt();
    try { await installEvent.userChoice; } catch {}
    installEvent = null;
    root.classList.remove("can-install");
  }

  /* ---------- Pacchetto dei quiz ---------- */
  const PACK_FILES = /\.(txt|json|html?|png|jpe?g|gif|webp|mp3|m4a|wav|ogg|mp4|webm)$/i;
  const okPath = p => typeof p === "string" && /^(quiz|test)\//.test(p) && !/(^|\/)\.\.(\/|$)/.test(p) && PACK_FILES.test(p);
  const urlOf = p => p.split("/").map(encodeURIComponent).join("/");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const today = () => new Date().toLocaleDateString("sv");   // 2026-12-11

  async function listAll() {
    const res = await fetch("/__all", {cache: "no-store"});
    if (!res.ok) throw new Error("non riesco a leggere l'elenco dei quiz.");
    return (await res.json()).filter(okPath);
  }
  const toBase64 = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  function fromBase64(b64) {
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  async function post(kind, path, body) {
    const res = await fetch(`/__${kind}?path=${encodeURIComponent(path)}`, {method: "POST", headers: {"X-Frugames": "1"}, body});
    if (!res.ok) throw new Error(`${path}: ${kind === "write" ? "salvataggio" : "eliminazione"} non riuscito.`);
  }

  async function buildPack(progress) {
    const paths = await listAll(), files = [];
    for (let i = 0; i < paths.length; i++) {
      progress(`Preparo il pacchetto… ${i + 1} di ${paths.length}`);
      const res = await fetch(urlOf(paths[i]), {cache: "no-store"});
      if (!res.ok) throw new Error(`${paths[i]}: file non leggibile.`);
      files.push({p: paths[i], d: await toBase64(await res.blob())});
    }
    const text = JSON.stringify({frugames: 1, creato: new Date().toISOString(), da: TABLET ? "tablet" : "PC", file: files});
    return {file: new File([text], `Frugames pacchetto ${today()}${TABLET ? " (tablet)" : ""}.json`, {type: "application/json"}), count: files.length};
  }

  async function savePack(file) {
    if (TABLET && navigator.canShare?.({files: [file]})) {
      try { await navigator.share({files: [file], title: "Pacchetto Frugames"}); return "condiviso"; }
      catch (error) { if (error?.name === "AbortError") return "annullato"; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return "scaricato";
  }

  async function loadPack(file, progress) {
    let pack;
    try { pack = JSON.parse(await file.text()); } catch { throw new Error("questo file non è un pacchetto di Frugames."); }
    if (pack?.frugames !== 1 || !Array.isArray(pack.file)) throw new Error("questo file non è un pacchetto di Frugames.");
    const files = pack.file.filter(f => okPath(f?.p) && typeof f.d === "string");
    if (!files.length) throw new Error("il pacchetto è vuoto.");
    let removed = 0;
    if (TABLET) {
      // Sul tablet il pacchetto sostituisce tutto: i quiz che nel pacchetto non ci sono vengono tolti.
      const keep = new Set(files.map(f => f.p));
      const extra = (await listAll()).filter(p => !keep.has(p));
      for (let i = 0; i < extra.length; i++) { progress(`Tolgo i quiz vecchi… ${i + 1} di ${extra.length}`); await post("delete", extra[i]); removed++; }
    }
    for (let i = 0; i < files.length; i++) {
      progress(`Carico i quiz… ${i + 1} di ${files.length}`);
      await post("write", files[i].p, fromBase64(files[i].d));
    }
    return {count: files.length, removed, from: pack.da, when: pack.creato};
  }

  /* ---------- Sincronizza con GitHub (telefono e tablet) ----------
     Per ogni file confronta tre versioni: quella dell'ultima sincronizzazione (base), quella del
     dispositivo e quella su GitHub. Chi è cambiato vince; se sono cambiati tutti e due, le domande
     (file .json con "items") si uniscono domanda per domanda, gli altri file tengono la versione di
     GitHub e quella del dispositivo resta accanto come "(copia telefono)". */
  const GH_KEY = "frugames-github", SYNC_KEY = "frugames-sync";
  const readKey = k => { try { return JSON.parse(localStorage.getItem(k)) || null; } catch { return null; } };
  async function gh(conf, path, opts = {}) {
    // Niente "/" finale: per ".../Frugames/" GitHub rifiuta il controllo CORS e il browser dice solo "Failed to fetch".
    const res = await fetch(`https://api.github.com/repos/${conf.repo}${path ? "/" + path : ""}`, {cache: "no-store", ...opts,
      headers: {Authorization: `Bearer ${conf.token}`, Accept: "application/vnd.github+json", ...(opts.body ? {"Content-Type": "application/json"} : {})}});
    if (!res.ok) {
      const error = new Error(res.status === 401 ? "la chiave GitHub non è valida o è scaduta."
        : res.status === 404 ? "repository non trovato, oppure la chiave non lo apre."
        : res.status === 403 ? "la chiave non ha il permesso di scrivere (serve Contents: Read and write)."
        : `GitHub ha risposto con l'errore ${res.status}.`);
      error.status = res.status;
      throw error;
    }
    return res.json();
  }
  // Lo stesso codice che usa git per riconoscere un file: SHA-1 di "blob <lunghezza>\0" + contenuto.
  async function blobSha(bytes) {
    const head = new TextEncoder().encode(`blob ${bytes.length}\0`), all = new Uint8Array(head.length + bytes.length);
    all.set(head);
    all.set(bytes, head.length);
    return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  // Che cosa fare di ogni file: base = ultima sincronizzazione, local = dispositivo, remote = GitHub (percorso -> codice).
  function syncPlan(base, local, remote) {
    const plan = {down: [], up: [], delLocal: [], delRemote: [], both: []};
    for (const p of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const L = local[p], R = remote[p], B = base[p];
      if (L === R) continue;
      if (L === B) plan[R ? "down" : "delLocal"].push(p);
      else if (R === B) plan[L ? "up" : "delRemote"].push(p);
      else if (!L) plan.down.push(p);          // cancellato qui, cambiato su GitHub: vince la modifica
      else if (!R) plan.up.push(p);            // cancellato su GitHub, cambiato qui: vince la modifica
      else plan.both.push(p);
    }
    return plan;
  }
  // Unisce due versioni di un file di domande ({items: [{id, ...}]}) partendo dalla base comune.
  function mergeItems(base, mine, theirs) {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const pick = (b, m, t, has) => same(m, t) ? [has.m, m] : !has.b ? (has.m ? [true, m] : [has.t, t])
      : same(m, b) ? [has.t, t] : same(t, b) ? [has.m, m] : has.m ? [true, m] : [has.t, t];
    const byId = list => new Map((list || []).map(it => [it.id, it]));
    const B = byId(base.items), M = byId(mine.items), T = byId(theirs.items), out = {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (k === "items") continue;
      const [keep, v] = pick(base[k], mine[k], theirs[k], {b: k in base, m: k in mine, t: k in theirs});
      if (keep) out[k] = v;
    }
    out.items = [];
    for (const id of new Set([...T.keys(), ...M.keys()])) {
      const [keep, v] = pick(B.get(id), M.get(id), T.get(id), {b: B.has(id), m: M.has(id), t: T.has(id)});
      if (keep) out.items.push(v);
    }
    return out;
  }
  const mergeable = (...docs) => docs.every(d => d && typeof d === "object" && Array.isArray(d.items) && d.items.every(it => it && it.id));
  const copyName = p => p.replace(/(\.[^./]+)$/, ` (copia ${TABLET ? "telefono" : "PC"})$1`);
  const bytesOf = async p => {
    const res = await fetch(urlOf(p), {cache: "no-store"});
    if (!res.ok) throw new Error(`${p}: file non leggibile.`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const parse = bytes => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } };

  async function syncGitHub(conf, progress, firstTime) {
    const ref = await gh(conf, "git/ref/heads/main"), head = ref.object.sha;
    const commit = await gh(conf, `git/commits/${head}`);
    const tree = await gh(conf, `git/trees/${commit.tree.sha}?recursive=1`);
    if (tree.truncated) throw new Error("il repository è troppo grande per sincronizzarlo da qui.");
    const remote = {};
    for (const e of tree.tree) if (e.type === "blob" && okPath(e.path)) remote[e.path] = e.sha;
    const state = readKey(SYNC_KEY);
    const base = !firstTime && state?.repo === conf.repo ? state.files : null;
    const local = {}, localBytes = {}, paths = await listAll();
    for (let i = 0; i < paths.length; i++) {
      progress(`Controllo i quiz del dispositivo… ${i + 1} di ${paths.length}`);
      localBytes[paths[i]] = await bytesOf(paths[i]);
      local[paths[i]] = await blobSha(localBytes[paths[i]]);
    }
    // Prima volta: il dispositivo prende tutto da GitHub (come caricare un pacchetto).
    const plan = base ? syncPlan(base, local, remote)
      : {down: Object.keys(remote).filter(p => local[p] !== remote[p]), up: [], delLocal: paths.filter(p => !(p in remote)), delRemote: [], both: []};
    const blobBytes = async sha => fromBase64((await gh(conf, `git/blobs/${sha}`)).content.replace(/\s/g, ""));
    const writeLocal = {}, upload = {};   // percorso -> contenuto
    for (const p of plan.up) upload[p] = localBytes[p];
    let merged = 0, copies = 0;
    for (const p of plan.both) {
      progress(`Unisco le modifiche di ${esc(p.split("/").pop())}…`);
      const theirs = await blobBytes(remote[p]), b = base[p] ? parse(await blobBytes(base[p])) : {items: []};
      const m = parse(localBytes[p]), t = parse(theirs);
      if (/\.json$/i.test(p) && mergeable(b, m, t)) {
        writeLocal[p] = upload[p] = new TextEncoder().encode(JSON.stringify(mergeItems(b, m, t), null, 1));
        merged++;
      } else {
        writeLocal[p] = theirs;
        writeLocal[copyName(p)] = upload[copyName(p)] = localBytes[p];
        copies++;
      }
    }
    // Prima le modifiche su GitHub: se nel frattempo qualcun altro ha caricato, si ricomincia senza aver toccato niente qui.
    const final = {...remote}, ups = Object.keys(upload);
    let newHead = head;
    if (ups.length || plan.delRemote.length) {
      const entries = [];
      for (let i = 0; i < ups.length; i++) {
        progress(`Carico su GitHub… ${i + 1} di ${ups.length}`);
        const blob = await gh(conf, "git/blobs", {method: "POST", body: JSON.stringify({content: await toBase64(new Blob([upload[ups[i]]])), encoding: "base64"})});
        entries.push({path: ups[i], mode: "100644", type: "blob", sha: blob.sha});
        final[ups[i]] = blob.sha;
      }
      for (const p of plan.delRemote) { entries.push({path: p, mode: "100644", type: "blob", sha: null}); delete final[p]; }
      const newTree = await gh(conf, "git/trees", {method: "POST", body: JSON.stringify({base_tree: commit.tree.sha, tree: entries})});
      const newCommit = await gh(conf, "git/commits", {method: "POST", body: JSON.stringify({
        message: `Modifiche dal telefono/tablet del ${new Date().toLocaleString("it-IT")}`, tree: newTree.sha, parents: [head]})});
      try { await gh(conf, "git/refs/heads/main", {method: "PATCH", body: JSON.stringify({sha: newCommit.sha})}); }
      catch (error) { if (error.status === 422) return {retry: true}; throw error; }
      newHead = newCommit.sha;
    }
    // Poi le modifiche sul dispositivo.
    for (let i = 0; i < plan.delLocal.length; i++) { progress(`Tolgo i file cancellati… ${i + 1} di ${plan.delLocal.length}`); await post("delete", plan.delLocal[i]); }
    for (let i = 0; i < plan.down.length; i++) {
      progress(`Scarico da GitHub… ${i + 1} di ${plan.down.length}`);
      await post("write", plan.down[i], await blobBytes(remote[plan.down[i]]));
    }
    for (const [p, bytes] of Object.entries(writeLocal)) await post("write", p, bytes);
    localStorage.setItem(SYNC_KEY, JSON.stringify({repo: conf.repo, commit: newHead, when: new Date().toISOString(), files: final}));
    return {down: plan.down.length, up: plan.up.length, deleted: plan.delLocal.length + plan.delRemote.length, merged, copies};
  }
  // Prova della logica (nella console: FRU_SYNC_SELFTEST()). Non tocca né i quiz né GitHub.
  window.FRU_SYNC_SELFTEST = () => {
    const p = syncPlan({a: 1, b: 1, c: 1, d: 1, e: 1}, {a: 1, b: 2, c: 1, e: 3, n: 9}, {a: 1, b: 1, c: 5, d: 1, e: 4, r: 8});
    const okPlan = JSON.stringify(p) === JSON.stringify({down: ["c", "r"], up: ["b", "n"], delLocal: [], delRemote: ["d"], both: ["e"]});
    const base = {name: "x", items: [{id: 1, q: "a"}, {id: 2, q: "b"}, {id: 3, q: "c"}]};
    const mine = {name: "x", items: [{id: 1, q: "a"}, {id: 2, q: "B"}, {id: 4, q: "nuova qui"}]};                     // cambia 2, toglie 3, aggiunge 4
    const theirs = {name: "y", items: [{id: 1, q: "A"}, {id: 2, q: "b"}, {id: 3, q: "c"}, {id: 5, q: "nuova là"}]};   // cambia 1 e il nome, aggiunge 5
    const m = mergeItems(base, mine, theirs);
    const okMerge = JSON.stringify(m) === JSON.stringify({name: "y", items: [{id: 1, q: "A"}, {id: 2, q: "B"}, {id: 5, q: "nuova là"}, {id: 4, q: "nuova qui"}]});
    return okPlan && okMerge ? "ok" : {plan: p, merge: m};
  };

  /* ---------- Finestra "Trasferisci quiz" ---------- */
  let busy = false;
  async function openTransfer(welcome = false) {
    document.querySelector(".app-dialog")?.remove();
    const overlay = document.createElement("div");
    overlay.className = "ed-overlay app-dialog";
    overlay.innerHTML = `<div class="ed-dialog ed-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="app-dlg-title">
        <h3 id="app-dlg-title">📦 Trasferisci quiz</h3>
        ${welcome ? `<div class="ed-note is-warn"><span>Su questo tablet non ci sono ancora quiz: carica il pacchetto preparato sul PC.</span></div>` : ""}
        <p class="app-where"><span data-app-count>conto i quiz…</span> · Frugames versione ${typeof FRU_VERSION === "string" ? FRU_VERSION : "?"}</p>
        <div class="app-steps">
          <div class="app-step">
            <h4>⬇️ Crea il pacchetto</h4>
            <p>${TABLET ? "Tutti i quiz del tablet in un solo file, da riportare sul PC (o da tenere come copia)." : "Tutti i quiz del PC (anche quelli di prova e le sessioni) in un solo file. Mandalo al tablet come preferisci: Drive, WhatsApp, e-mail o cavo."}</p>
            <button class="plain-button app-main-btn" type="button" data-app="pack">⬇️ Crea il pacchetto</button>
          </div>
          <div class="app-step">
            <h4>⬆️ Carica un pacchetto</h4>
            <p>${TABLET ? "I quiz del tablet vengono <b>sostituiti</b> da quelli del pacchetto." : "I file del pacchetto sostituiscono quelli del PC (le versioni vecchie finiscono nelle copie di sicurezza); i quiz che nel pacchetto non ci sono restano."}</p>
            <button class="plain-button app-main-btn" type="button" data-app="load">⬆️ Carica un pacchetto</button>
            <input type="file" accept=".json,application/json" hidden data-app-file>
          </div>
          ${TABLET ? `<div class="app-step app-sync">
            <h4>☁️ Sincronizza con GitHub</h4>
            <p data-app-sync-info></p>
            <div class="app-sync-form" data-app-sync-form hidden>
              <label class="ed-field ed-wide"><span class="ed-lab">Repository</span><input class="g3-input" type="text" data-app-repo autocomplete="off" autocapitalize="off" spellcheck="false"></label>
              <label class="ed-field ed-wide"><span class="ed-lab">Chiave (token) di GitHub</span><input class="g3-input" type="password" data-app-token autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_…"></label>
              <div><button class="plain-button app-main-btn" type="button" data-app="sync-save">💾 Salva la chiave</button>
                <button class="plain-button" type="button" data-app="sync-forget">Cancella la chiave</button></div>
            </div>
            <div><button class="plain-button app-main-btn" type="button" data-app="sync">☁️ Sincronizza ora</button>
              <button class="plain-button" type="button" data-app="sync-key">🔑 Chiave</button></div>
          </div>` : ""}
        </div>
        <div class="app-status" aria-live="polite"></div>
        ${TABLET && !isApp() ? `<p class="app-tip">📲 <b>Per averla come app:</b> su Android menù ⋮ del browser → <i>Installa app</i> (o <i>Aggiungi a schermata Home</i>); su iPad tasto Condividi → <i>Aggiungi alla schermata Home</i>; sul PC (Chrome o Edge) pulsante <i>📲 Installa l'app</i> nella schermata d'inizio o icona ⊕ nella barra dell'indirizzo. Così si apre come un programma e funziona anche senza internet.</p>` : ""}
        <div class="ed-dialog-actions"><button class="plain-button" type="button" data-app="close">Chiudi</button></div>
      </div>`;
    document.body.append(overlay);
    const status = overlay.querySelector(".app-status");
    const say = (text, kind = "") => { status.className = "app-status" + (kind ? " is-" + kind : ""); status.innerHTML = text; };
    const count = overlay.querySelector("[data-app-count]");
    swReady().then(listAll).then(list => { count.textContent = list.length ? `${list.length} file di quiz.` : "nessun quiz."; })
      .catch(() => { count.textContent = "quiz non leggibili."; });
    const syncInfo = () => {
      const info = overlay.querySelector("[data-app-sync-info]");
      if (!info) return;
      const conf = readKey(GH_KEY), state = readKey(SYNC_KEY);
      info.innerHTML = !conf ? "Scarica le novità da GitHub e carica le modifiche fatte qui. La prima volta serve la <b>chiave</b> di GitHub: tocca 🔑 Chiave."
        : `Repository <b>${esc(conf.repo)}</b>. ${state?.repo === conf.repo ? `Ultima sincronizzazione: <b>${new Date(state.when).toLocaleString("it-IT", {dateStyle: "short", timeStyle: "short"})}</b>.` : "Mai sincronizzato: la prima volta i quiz di qui vengono <b>sostituiti</b> da quelli su GitHub."}`;
    };
    syncInfo();

    overlay.addEventListener("click", async event => {
      if (event.target === overlay && !busy) { overlay.remove(); return; }
      const btn = event.target.closest("[data-app]");
      if (!btn || busy) return;
      const act = btn.dataset.app;
      if (act === "close") { overlay.remove(); if (overlay.dataset.reload) location.reload(); return; }
      if (act === "load") { overlay.querySelector("[data-app-file]").click(); return; }
      const form = overlay.querySelector("[data-app-sync-form]");
      if (act === "sync-key") {
        form.hidden = !form.hidden;
        overlay.querySelector("[data-app-repo]").value = readKey(GH_KEY)?.repo || "Giuliolay02/Frugames";
        return;
      }
      if (act === "sync-forget") {
        localStorage.removeItem(GH_KEY);
        overlay.querySelector("[data-app-token]").value = "";
        form.hidden = true;
        syncInfo();
        say("Chiave cancellata da questo dispositivo.", "ok");
        return;
      }
      if (act === "sync-save") {
        const repo = overlay.querySelector("[data-app-repo]").value.trim(), token = overlay.querySelector("[data-app-token]").value.trim();
        if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { say("Scrivi il repository come <b>nome-utente/nome-repository</b>.", "error"); return; }
        if (!token) { say("Incolla la chiave di GitHub.", "error"); return; }
        busy = true;
        say("Provo la chiave…");
        try {
          const info = await gh({repo, token}, "");
          if (!info.permissions?.push) throw new Error("la chiave apre il repository ma non può scriverci (serve Contents: Read and write).");
          localStorage.setItem(GH_KEY, JSON.stringify({repo, token}));
          overlay.querySelector("[data-app-token]").value = "";
          form.hidden = true;
          syncInfo();
          say("Chiave salvata. Ora tocca <b>☁️ Sincronizza ora</b>.", "ok");
        } catch (error) { say("Chiave non salvata: " + esc(error.message), "error"); }
        busy = false;
        return;
      }
      if (act === "sync") {
        const conf = readKey(GH_KEY);
        if (!conf) { form.hidden = false; overlay.querySelector("[data-app-repo]").value = "Giuliolay02/Frugames"; say("Prima salva la chiave di GitHub.", "error"); return; }
        const state = readKey(SYNC_KEY), firstTime = state?.repo !== conf.repo;
        busy = true;
        try {
          await swReady();
          if (firstTime && (await listAll()).length && !await fruConfirm("Prima sincronizzazione: i quiz di questo dispositivo vengono sostituiti da quelli su GitHub. Continuare?")) { busy = false; return; }
          let r;
          for (let i = 0; i < 3 && !(r && !r.retry); i++) r = await syncGitHub(conf, t => say(t), firstTime);
          if (r.retry) throw new Error("GitHub è cambiato mentre sincronizzavo: riprova.");
          const parts = [r.down && `${r.down} scaricati`, r.up && `${r.up} caricati`, r.deleted && `${r.deleted} tolti`, r.merged && `${r.merged} uniti`].filter(Boolean);
          say(`Fatto: ${parts.length ? parts.join(", ") : "era già tutto in pari"}.${r.copies ? ` <br>⚠️ ${r.copies} file erano cambiati sia qui sia su GitHub: c'è la versione di GitHub e accanto quella di qui come «(copia telefono)».` : ""}${parts.length ? " Chiudi per ripartire con i quiz aggiornati." : ""}`, r.copies ? "" : "ok");
          if (parts.length) overlay.dataset.reload = "1";
          syncInfo();
          listAll().then(list => { count.textContent = `${list.length} file di quiz.`; }).catch(() => {});
        } catch (error) {
          say("Sincronizzazione non riuscita: " + esc(/fetch|network/i.test(error.message) ? "manca internet o GitHub non risponde." : error.message) + " I quiz di qui non sono stati persi.", "error");
        }
        busy = false;
        return;
      }
      if (act === "pack") {
        busy = true;
        try {
          const {file, count: n} = await buildPack(t => say(t));
          overlay.packFile = file;
          say(`Pacchetto pronto: <b>${n} file</b>, ${(file.size / 1048576).toLocaleString("it-IT", {maximumFractionDigits: 1})} MB. <button class="plain-button app-main-btn" type="button" data-app="save">💾 Salva il pacchetto</button>`, "ok");
        } catch (error) { say("Non riuscito: " + esc(error.message), "error"); }
        busy = false;
        return;
      }
      if (act === "save" && overlay.packFile) {
        const how = await savePack(overlay.packFile);
        if (how !== "annullato") say(`Pacchetto ${how}: <b>${esc(overlay.packFile.name)}</b>${how === "scaricato" ? " (nella cartella dei download)" : ""}.`, "ok");
      }
    });

    overlay.querySelector("[data-app-file]").addEventListener("change", async event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || busy) return;
      if (!await fruConfirm(TABLET ? `Sostituire i quiz del tablet con quelli di "${file.name}"?` : `Copiare sul PC i quiz di "${file.name}"? I file con lo stesso nome vengono sostituiti (le versioni vecchie restano nelle copie di sicurezza).`)) return;
      busy = true;
      try {
        await swReady();
        const r = await loadPack(file, t => say(t));
        say(`Fatto: <b>${r.count} file</b> caricati${r.removed ? `, ${r.removed} tolti` : ""}${r.from ? ` (pacchetto del ${esc(r.from)}${r.when ? ", " + new Date(r.when).toLocaleString("it-IT", {dateStyle: "short", timeStyle: "short"}) : ""})` : ""}. Chiudi per ripartire con i quiz nuovi.`, "ok");
        overlay.dataset.reload = "1";
        listAll().then(list => { count.textContent = `${list.length} file di quiz.`; }).catch(() => {});
      } catch (error) { say("Non riuscito: " + esc(error.message), "error"); }
      busy = false;
    });
  }

  document.addEventListener("click", event => {
    const btn = event.target.closest("[data-app]");
    if (!btn || btn.closest(".app-dialog")) return;
    const act = btn.dataset.app;
    if (act === "fs") toggleFullscreen();
    else if (act === "install") install();
    else if (act === "transfer") openTransfer();
  });
  addEventListener("keydown", event => {
    if (event.key === "Escape" && !busy && document.querySelector(".app-dialog")) { event.stopImmediatePropagation(); document.querySelector(".app-dialog").remove(); }
  }, true);

  // Domande di prova: l'app online le ha in "esempi/" (Prepara app online); se il dispositivo non ha test/, le copia lì.
  async function seedTest(list) {
    if (list.some(p => p.startsWith("test/"))) return list;
    const res = await fetch("esempi/elenco.json", {cache: "no-store"}).catch(() => null);
    if (!res?.ok) return list;
    for (const rel of await res.json()) {
      if (!okPath("test/" + rel)) continue;
      const file = await fetch("esempi/" + urlOf(rel), {cache: "no-store"});
      if (file.ok) await post("write", "test/" + rel, await file.blob());
    }
    return listAll();
  }
  // Primo avvio sul tablet senza quiz veri: si apre subito la finestra per caricarli.
  if (TABLET) swReady().then(listAll).then(seedTest)
    .then(list => { if (list && !list.some(p => p.startsWith("quiz/"))) openTransfer(true); }).catch(() => {});
})();
