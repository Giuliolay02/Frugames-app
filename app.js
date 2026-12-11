/* Frugames come app (tablet):
   - schermo intero e schermo sempre acceso durante la serata;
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
  const isApp = () => matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches || navigator.standalone === true;
  function syncClasses() {
    root.classList.toggle("can-fs", canFs && !isApp());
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
  addEventListener("beforeinstallprompt", event => { event.preventDefault(); installEvent = event; root.classList.add("can-install"); });
  addEventListener("appinstalled", () => { installEvent = null; root.classList.remove("can-install"); });
  async function install() {
    if (!installEvent) return;
    installEvent.prompt();
    try { await installEvent.userChoice; } catch {}
    installEvent = null;
    root.classList.remove("can-install");
  }

  /* ---------- Pacchetto dei quiz ---------- */
  const PACK_FILES = /\.(txt|json|html?|png|jpe?g|gif|webp)$/i;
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

  /* ---------- Finestra "Trasferisci quiz" ---------- */
  let busy = false;
  async function openTransfer(welcome = false) {
    document.querySelector(".app-dialog")?.remove();
    const overlay = document.createElement("div");
    overlay.className = "ed-overlay app-dialog";
    overlay.innerHTML = `<div class="ed-dialog ed-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="app-dlg-title">
        <h3 id="app-dlg-title">📦 Trasferisci quiz</h3>
        ${welcome ? `<div class="ed-note is-warn"><span>Su questo tablet non ci sono ancora quiz: carica il pacchetto preparato sul PC.</span></div>` : ""}
        <p class="app-where">${TABLET ? "📱 Questo è il <b>tablet</b>" : "💻 Questo è il <b>PC</b>"}: <span data-app-count>conto i quiz…</span></p>
        <div class="app-steps">
          <div class="app-step">
            <h4>⬇️ Crea il pacchetto</h4>
            <p>${TABLET ? "Tutti i quiz del tablet in un solo file, da riportare sul PC (o da tenere come copia)." : "Tutti i quiz del PC (anche quelli di prova e le serate) in un solo file. Mandalo al tablet come preferisci: Drive, WhatsApp, e-mail o cavo."}</p>
            <button class="plain-button app-main-btn" type="button" data-app="pack">⬇️ Crea il pacchetto</button>
          </div>
          <div class="app-step">
            <h4>⬆️ Carica un pacchetto</h4>
            <p>${TABLET ? "I quiz del tablet vengono <b>sostituiti</b> da quelli del pacchetto." : "I file del pacchetto sostituiscono quelli del PC (le versioni vecchie finiscono nelle copie di sicurezza); i quiz che nel pacchetto non ci sono restano."}</p>
            <button class="plain-button app-main-btn" type="button" data-app="load">⬆️ Carica un pacchetto</button>
            <input type="file" accept=".json,application/json" hidden data-app-file>
          </div>
        </div>
        <div class="app-status" aria-live="polite"></div>
        ${TABLET && !isApp() ? `<p class="app-tip">📲 <b>Per averla come app:</b> su Android menù ⋮ del browser → <i>Installa app</i> (o <i>Aggiungi a schermata Home</i>); su iPad tasto Condividi → <i>Aggiungi alla schermata Home</i>. Così si apre a schermo intero e funziona anche senza internet.</p>` : ""}
        <div class="ed-dialog-actions"><button class="plain-button" type="button" data-app="close">Chiudi</button></div>
      </div>`;
    document.body.append(overlay);
    const status = overlay.querySelector(".app-status");
    const say = (text, kind = "") => { status.className = "app-status" + (kind ? " is-" + kind : ""); status.innerHTML = text; };
    const count = overlay.querySelector("[data-app-count]");
    swReady().then(listAll).then(list => { count.textContent = list.length ? `${list.length} file di quiz.` : "nessun quiz."; })
      .catch(() => { count.textContent = "quiz non leggibili."; });

    overlay.addEventListener("click", async event => {
      if (event.target === overlay && !busy) { overlay.remove(); return; }
      const btn = event.target.closest("[data-app]");
      if (!btn || busy) return;
      const act = btn.dataset.app;
      if (act === "close") { overlay.remove(); if (overlay.dataset.reload) location.reload(); return; }
      if (act === "load") { overlay.querySelector("[data-app-file]").click(); return; }
      if (act === "pack") {
        busy = true;
        try {
          const {file, count: n} = await buildPack(t => say(t));
          overlay.packFile = file;
          say(`Pacchetto pronto: <b>${n} file</b>, ${(file.size / 1048576).toFixed(1)} MB. <button class="plain-button app-main-btn" type="button" data-app="save">💾 Salva il pacchetto</button>`, "ok");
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
      if (!confirm(TABLET ? `Sostituire i quiz del tablet con quelli di "${file.name}"?` : `Copiare sul PC i quiz di "${file.name}"? I file con lo stesso nome vengono sostituiti (le versioni vecchie restano nelle copie di sicurezza).`)) return;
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

  // Primo avvio sul tablet senza quiz: si apre subito la finestra per caricarli.
  if (TABLET) swReady().then(listAll)
    .then(list => { if (list && !list.length) openTransfer(true); }).catch(() => {});
})();
