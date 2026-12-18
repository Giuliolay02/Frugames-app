/* Frugames — 📱 Risposte dai telefoni (punto 64).
   Il tablet (o il PC) è il centro: per ogni telefono mostra un QR con l'indirizzo dell'app online e i dati del
   collegamento; il telefono lo inquadra con la fotocamera, si apre la pagina per rispondere, che mostra a sua volta
   un QR; il tablet lo inquadra (📷) e i due sono collegati direttamente (WebRTC, sulla stessa wifi, senza server).
   I giochi a risposte scritte si registrano in TEL_GAMES: un gioco nuovo con risposte scritte va aggiunto lì. */
(() => {
  /* ---------- Codice QR (byte, correzione L, versioni 1-20) ---------- */
  const QR_EC = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28];
  const QR_BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];
  const qrRaw = v => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
  const qrCap = v => Math.floor(qrRaw(v) / 8) - QR_EC[v] * QR_BLOCKS[v];
  const gfMul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; };
  function rsDivisor(deg) {
    const r = Array(deg).fill(0); r[deg - 1] = 1; let root = 1;
    for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = gfMul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = gfMul(root, 2); }
    return r;
  }
  function rsRem(data, div) {
    const r = div.map(() => 0);
    for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gfMul(c, f); }); }
    return r;
  }
  // Restituisce la matrice (true = nero) oppure null se il testo è troppo lungo.
  function qrMatrix(text) {
    const bytes = [...new TextEncoder().encode(text)];
    let v = 1;
    while (v <= 20 && 4 + (v <= 9 ? 8 : 16) + bytes.length * 8 > qrCap(v) * 8) v++;
    if (v > 20) return null;
    const bits = [], put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4); put(bytes.length, v <= 9 ? 8 : 16); bytes.forEach(b => put(b, 8));
    const capBits = qrCap(v) * 8;
    put(0, Math.min(4, capBits - bits.length)); put(0, (8 - bits.length % 8) % 8);
    for (let pad = 0xEC; bits.length < capBits; pad ^= 0xEC ^ 0x11) put(pad, 8);
    const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
    // Blocchi con correzione d'errore, poi intercalati.
    const nb = QR_BLOCKS[v], ecl = QR_EC[v], raw = Math.floor(qrRaw(v) / 8), nShort = nb - raw % nb, shortLen = Math.floor(raw / nb), div = rsDivisor(ecl);
    const blocks = []; let k = 0;
    for (let i = 0; i < nb; i++) {
      const d = data.slice(k, k += shortLen - ecl + (i < nShort ? 0 : 1)), e = rsRem(d, div);
      if (i < nShort) d.push(0);
      blocks.push(d.concat(e));
    }
    const words = [];
    for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - ecl || j >= nShort) words.push(b[i]); });
    // Disegno: (x, y) = colonna, riga.
    const size = v * 4 + 17, mod = [...Array(size)].map(() => Array(size).fill(false)), fn = [...Array(size)].map(() => Array(size).fill(false));
    const set = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(([cx, cy]) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, dist = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, dist !== 2 && dist !== 4);
      }
    });
    if (v > 1) {
      const n = Math.floor(v / 7) + 2, stepA = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, pos = [6];
      for (let p = size - 7; pos.length < n; p -= stepA) pos.splice(1, 0, p);
      pos.forEach((x, i) => pos.forEach((y, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }));
    }
    const drawFormat = mask => {
      const d = (1 << 3) | mask; let r = d;   // 1 = correzione L
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412, bit = i => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true);
    };
    drawFormat(0);
    if (v >= 7) {
      let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
      const b = (v << 12) | r;
      for (let i = 0; i < 18; i++) { const dark = ((b >>> i) & 1) === 1, a = size - 11 + i % 3, c = Math.floor(i / 3); set(a, c, dark); set(c, a, dark); }
    }
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fn[y][x] && i < words.length * 8) { mod[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
      }
    }
    const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
      (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
    const applyMask = m => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x]; };
    // Maschera con meno strisce lunghe e nero/bianco più bilanciato (penalità semplificata: basta per la lettura).
    const penalty = () => {
      let p = 0, dark = 0;
      for (let a = 0; a < size; a++) for (const row of [true, false]) {
        let run = 0, prev = null;
        for (let b = 0; b < size; b++) {
          const c = row ? mod[a][b] : mod[b][a];
          if (c === prev) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else { run = 1; prev = c; }
          if (row && c) dark++;
        }
      }
      return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
    };
    let best = 0, bestP = Infinity;
    for (let m = 0; m < 8; m++) { applyMask(m); drawFormat(m); const p = penalty(); if (p < bestP) { bestP = p; best = m; } applyMask(m); }
    applyMask(best); drawFormat(best);
    return mod;
  }
  function qrSvg(text) {
    const m = qrMatrix(text);
    if (!m) return `<p class="tel-err">Codice troppo lungo per un QR.</p>`;
    const n = m.length, q = 4;
    let d = "";
    m.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + q} ${y + q}h1v1h-1z`; }));
    return `<svg class="tel-qr" viewBox="0 0 ${n + 2 * q} ${n + 2 * q}" shape-rendering="crispEdges" role="img" aria-label="Codice QR"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  window.FRU_QR = qrMatrix;   // per le prove

  /* ---------- Collegamento diretto (WebRTC) con dati compatti ---------- */
  // Del messaggio di collegamento teniamo solo ciò che serve: chiavi, impronta e indirizzi (così il QR resta piccolo).
  const b64 = hex => btoa(String.fromCharCode(...hex.split(":").map(h => parseInt(h, 16)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64 = s => [...atob(s.replace(/-/g, "+").replace(/_/g, "/"))].map(c => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")).join(":");
  function sdpPack(sdp) {
    const get = re => (sdp.match(re) || [])[1] || "";
    const cands = [...sdp.matchAll(/a=candidate:\S+ \d+ udp \d+ (\S+) (\d+) typ (host|srflx)/gi)].map(c => `${c[1]},${c[2]},${c[3][0]}`);
    return [get(/a=ice-ufrag:(\S+)/), get(/a=ice-pwd:(\S+)/), b64(get(/a=fingerprint:sha-256 (\S+)/)), ...new Set(cands)].join("*");
  }
  function sdpUnpack(s, setup) {
    const [ufrag, pwd, fp, ...cands] = String(s).trim().split("*");
    if (!ufrag || !pwd || !fp || !cands.length) throw new Error("codice non valido");
    return ["v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "a=msid-semantic: WMS",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0",
      `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, "a=ice-options:trickle", `a=fingerprint:sha-256 ${unb64(fp)}`,
      `a=setup:${setup}`, "a=mid:0", "a=sctp-port:5000", "a=max-message-size:262144",
      ...cands.map((c, i) => { const [ip, port, t] = c.split(","); return `a=candidate:${i + 1} 1 udp ${t === "h" ? 2113937151 : 1677729535} ${ip} ${port} typ ${t === "h" ? "host" : "srflx"} generation 0`; }),
      "a=end-of-candidates", ""].join("\r\n");
  }
  const newPc = () => new RTCPeerConnection({iceServers: navigator.onLine ? [{urls: "stun:stun.l.google.com:19302"}] : []});
  const gathered = pc => new Promise(res => {
    if (pc.iceGatheringState === "complete") return res();
    const t = setTimeout(res, 3000);
    pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); res(); } });
  });
  const ANS_PREFIX = "FRUTEL1:";
  const send = (dc, msg) => { try { if (dc?.readyState === "open") dc.send(JSON.stringify(msg)); } catch {} };
  const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
  const ONLINE_URL = "https://giuliolay02.github.io/Frugames-app/";
  const appUrl = () => /^https:$/.test(location.protocol) && !/^(localhost|127\.|\[::1\])/.test(location.hostname) ? location.origin + location.pathname : ONLINE_URL;

  /* ---------- Giochi con risposte scritte ---------- */
  // players(): nomi tra cui il telefono sceglie; open(): si può rispondere ora;
  // put(i, testo): {ok: messaggio} se va bene, altrimenti {err: motivo}; multi: più risposte per domanda (il campo si svuota).
  const TEL_GAMES = {
    3: {
      kind: "numero",
      players: () => g3InSetup ? [] : g3Players,
      question: () => g3Qs[step]?.question || "",
      open: () => !g3InSetup && g3States[step]?.phase === "input",
      put(i, text) {
        if (!Number.isFinite(parseNum(text))) return {err: "Scrivi un numero"};
        const st = g3States[step];
        st.answers[i] = text;
        (st.tel ||= {})[i] = true;
        const inp = activeView?.querySelector(`#g3-grid [data-ans="${i}"]`);
        if (inp) inp.outerHTML = telMark();
        activeView?.querySelector(`#g3-grid [data-p="${i}"] .pl-tel`)?.animate([{transform: "scale(1.3)"}, {transform: "scale(1)"}], {duration: 400});
        return {ok: ""};
      }
    },
    // Top 5 «📱 Dai telefoni» (scelto prima di iniziare): ogni risposta giusta sblocca la riga e dà i punti a chi l'ha scritta.
    11: {
      kind: "testo", multi: true,
      players: () => brInSetup || !brSetup.tel ? [] : brPlayers.map(p => p.name),
      question: () => brItems()[step]?.q || "",
      open: () => !brInSetup && brSetup.tel && !!brItems()[step] && t5Open[step]?.size < brItems()[step].items.length,
      turn: () => brPlayers[brTurn % brPlayers.length]?.name || "",
      put(i, text) {
        if (i !== brTurn % brPlayers.length) return {err: "Non è il tuo turno"};
        const r = t5Check(text, brPlayers[i].name);
        if (r.pos) brScore(i, 1, t5Points(r.pos));
        t5Pass();   // giusta o sbagliata, tocca al prossimo
        return r.pos ? {ok: `${r.text} +${t5Points(r.pos)}`} : {err: r.text};
      }
    }
  };
  const telMark = () => `<span class="pl-ans pl-tel" title="Risposta arrivata dal telefono (nascosta)">📱 ✔</span>`;
  window.telMark = telMark;
  const curGame = () => area === "play" && step >= 0 ? TEL_GAMES[mode] : null;

  /* ---------- Tablet: telefoni collegati ---------- */
  const phones = [];   // {pc, dc, n, who, state: "attesa" | "collegato" | "scollegato"}
  let phoneN = 0, hostLast = "", pending = null, scanStop = null;
  function hostState() {
    const g = curGame();
    if (!g) return {t: "st", game: area === "play" && step >= 0 ? gameTitle(mode) : "", open: false, players: [], key: ""};
    const open = !!g.open();
    return {t: "st", game: gameTitle(mode), q: g.question(), kind: g.kind, multi: !!g.multi, turn: g.turn?.() || "", open, players: [...g.players()], key: `${mode}:${step}:${open ? 1 : 0}`};
  }
  setInterval(() => {
    if (!phones.some(p => p.state === "collegato")) return;
    let s; try { s = JSON.stringify(hostState()); } catch { return; }
    if (s === hostLast) return;
    hostLast = s;
    phones.forEach(p => send(p.dc, JSON.parse(s)));
  }, 400);
  function onPhoneMsg(p, e) {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === "hello") { hostLast = ""; return; }
    if (m.t !== "ans") return;
    const g = curGame(), st = hostState();
    if (!g || !st.open || m.key !== st.key) return send(p.dc, {t: "no", key: m.key, msg: "Troppo tardi: la domanda è cambiata"});
    const i = st.players.indexOf(m.who);
    if (i < 0) return send(p.dc, {t: "no", key: m.key, msg: "Scegli chi sei"});
    const r = g.put(i, String(m.text || "").slice(0, 200));
    p.who = m.who;
    send(p.dc, r.err ? {t: "no", key: m.key, msg: r.err} : {t: "ok", key: m.key, msg: r.ok || ""});
    telRefresh();
  }
  function wire(p) {
    p.dc.onopen = () => { p.state = "collegato"; hostLast = ""; if (pending === p) pending = null; sayText = `✔ Telefono ${p.n} collegato.`; sayKind = "ok"; telRefresh(); };
    p.dc.onclose = () => { p.state = "scollegato"; telRefresh(); };
    p.dc.onmessage = e => onPhoneMsg(p, e);
    p.pc.onconnectionstatechange = () => { if (["failed", "closed"].includes(p.pc.connectionState)) { p.state = "scollegato"; telRefresh(); } };
  }
  async function newOffer() {
    if (pending) { try { pending.pc.close(); } catch {} phones.splice(phones.indexOf(pending), 1); }
    const p = {pc: newPc(), n: ++phoneN, who: "", state: "attesa", code: ""};
    p.dc = p.pc.createDataChannel("frugames");
    wire(p);
    phones.push(p); pending = p;
    telRefresh();
    await p.pc.setLocalDescription(await p.pc.createOffer());
    await gathered(p.pc);
    p.code = sdpPack(p.pc.localDescription.sdp);
    telRefresh();
  }
  async function takeAnswer(text) {
    const s = String(text || "").trim();
    const code = s.startsWith(ANS_PREFIX) ? s.slice(ANS_PREFIX.length) : s;
    if (!pending || pending.pc.signalingState !== "have-local-offer") { telSay("Prima tocca «➕ Collega un telefono».", "err"); return; }
    try {
      await pending.pc.setRemoteDescription({type: "answer", sdp: sdpUnpack(code, "active")});
      telSay("Collegamento in corso…");
    } catch { telSay("Questo non è il codice di un telefono di Frugames.", "err"); }
  }
  async function scan() {
    const box = document.querySelector(".tel-dlg [data-tel-cam]");
    if (!box) return;
    if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) { telSay("Qui la fotocamera non legge i QR: copia il codice dal telefono e incollalo qui sotto.", "err"); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: "environment"}}); }
    catch { telSay("Fotocamera non disponibile (permesso negato?).", "err"); return; }
    const video = document.createElement("video");
    video.playsInline = true; video.muted = true; video.srcObject = stream;
    box.replaceChildren(video); box.hidden = false;
    await video.play().catch(() => {});
    const det = new BarcodeDetector({formats: ["qr_code"]});
    let on = true;
    scanStop = () => { on = false; stream.getTracks().forEach(t => t.stop()); box.hidden = true; box.replaceChildren(); scanStop = null; telRefresh(); };
    telRefresh();
    while (on) {
      try {
        const found = (await det.detect(video)).map(c => c.rawValue).find(v => v.startsWith(ANS_PREFIX));
        if (found) { scanStop(); await takeAnswer(found); return; }
      } catch {}
      await new Promise(r => setTimeout(r, 250));
    }
  }

  /* ---------- Finestra «📱 Telefoni» ---------- */
  let sayText = "", sayKind = "";
  const telSay = (t, k = "") => { sayText = t; sayKind = k; telRefresh(); };
  function telPanelHtml() {
    const list = phones.filter(p => p.state !== "attesa");
    const url = pending?.code ? appUrl() + "#tel=" + pending.code : "";
    return `<h3>📱 Risposte dai telefoni</h3>
      <div class="tel-list">${list.length ? list.map(p => `<div class="tel-row is-${p.state}"><span>📱 Telefono ${p.n}${p.who ? " · <b>" + h(p.who) + "</b>" : ""}</span>
          <span class="tel-state">${p.state === "collegato" ? "✔ collegato" : "✕ scollegato"}</span>
          ${p.state === "collegato" ? `<button class="plain-button" type="button" data-tel="drop" data-n="${p.n}">Scollega</button>` : `<button class="plain-button" type="button" data-tel="forget" data-n="${p.n}">Togli</button>`}</div>`).join("")
        : `<p class="tel-empty">Nessun telefono collegato.</p>`}</div>
      ${pending ? `<div class="tel-pair">
          <ol class="tel-steps"><li>Col telefono (sulla <b>stessa wifi</b>) inquadra questo QR con la fotocamera e apri il link.</li>
            <li>Sul telefono comparirà un altro QR: tocca <b>📷 Inquadra il telefono</b> e mostralo al tablet.</li></ol>
          <div class="tel-qrbox">${url ? qrSvg(url) : `<p class="tel-wait">Preparo il codice…</p>`}</div>
          <div class="tel-cam" data-tel-cam hidden></div>
          <div class="tel-actions">${scanStop ? `<button class="plain-button" type="button" data-tel="camstop">✕ Ferma la fotocamera</button>`
            : `<button class="plain-button confirm" type="button" data-tel="scan"${url ? "" : " disabled"}>📷 Inquadra il telefono</button>`}</div>
          <details class="tel-manual"><summary>Senza fotocamera</summary>
            <p>Copia il link e aprilo sul telefono, poi incolla qui il codice che il telefono ti dà.</p>
            <div class="tel-actions"><button class="plain-button" type="button" data-tel="copylink"${url ? "" : " disabled"}>📋 Copia il link</button></div>
            <textarea class="g3-input tel-paste" rows="2" data-tel-paste placeholder="Codice del telefono (inizia con ${ANS_PREFIX})"></textarea>
            <div class="tel-actions"><button class="plain-button" type="button" data-tel="paste">✔ Usa il codice</button></div>
          </details>
        </div>` : ""}
      <p class="tel-say ${sayKind ? "is-" + sayKind : ""}" aria-live="polite">${h(sayText)}</p>
      <div class="ed-dialog-actions">${pending ? "" : `<button class="plain-button confirm" type="button" data-tel="add">➕ Collega un telefono</button>`}<button class="plain-button" type="button" data-tel="close">Chiudi</button></div>`;
  }
  function telRefresh() {
    document.querySelectorAll("[data-tel-count]").forEach(b => { const n = phones.filter(p => p.state === "collegato").length; b.textContent = n ? ` (${n})` : ""; });
    const d = document.querySelector(".tel-dlg .ed-dialog");
    if (!d || scanStop && d.querySelector("video")) {   // mentre la fotocamera è accesa aggiorno solo l'elenco
      if (d) { const l = d.querySelector(".tel-list"), tmp = document.createElement("div"); tmp.innerHTML = telPanelHtml(); l.replaceWith(tmp.querySelector(".tel-list")); d.querySelector(".tel-say").outerHTML = tmp.querySelector(".tel-say").outerHTML; }
      return;
    }
    const paste = d.querySelector("[data-tel-paste]")?.value || "", open = d.querySelector(".tel-manual")?.open;
    d.innerHTML = telPanelHtml();
    if (d.querySelector("[data-tel-paste]")) { d.querySelector("[data-tel-paste]").value = paste; d.querySelector(".tel-manual").open = !!open; }
  }
  function telOpen() {
    if (document.querySelector(".tel-dlg")) return;
    if (!("RTCPeerConnection" in window)) { fruAlert("Questo browser non sa collegare i telefoni."); return; }
    sayText = "";
    const o = document.createElement("div");
    o.className = "ed-overlay tel-dlg";
    o.innerHTML = `<div class="ed-dialog" role="dialog" aria-modal="true" aria-label="Risposte dai telefoni"></div>`;
    document.body.append(o);
    telRefresh();
    if (!phones.some(p => p.state === "collegato")) newOffer();
  }
  function telClose() {
    scanStop?.();
    if (pending) { try { pending.pc.close(); } catch {} phones.splice(phones.indexOf(pending), 1); pending = null; }
    document.querySelector(".tel-dlg")?.remove();
  }
  window.telOpen = telOpen;
  window.FRU_TEL_LINK = () => pending?.code ? appUrl() + "#tel=" + pending.code : "";   // per le prove
  window.telBtn = () => `<button class="plain-button" type="button" data-tel="open">📱 Telefoni<span data-tel-count>${(n => n ? ` (${n})` : "")(phones.filter(p => p.state === "collegato").length)}</span></button>`;

  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-tel]");
    if (!b || b.disabled || !b.dataset.tel) return;
    const p = phones.find(x => String(x.n) === b.dataset.n);
    switch (b.dataset.tel) {
      case "open": telOpen(); break;
      case "close": telClose(); break;
      case "add": sayText = ""; newOffer(); break;
      case "scan": telSay(""); scan(); break;
      case "camstop": scanStop?.(); break;
      case "paste": takeAnswer(document.querySelector("[data-tel-paste]")?.value); break;
      case "copylink": try { await navigator.clipboard.writeText(appUrl() + "#tel=" + pending.code); telSay("Link copiato."); } catch { telSay("Non riesco a copiare.", "err"); } break;
      case "drop": if (p) { try { p.pc.close(); } catch {} p.state = "scollegato"; telRefresh(); } break;
      case "forget": if (p) { phones.splice(phones.indexOf(p), 1); telRefresh(); } break;
    }
  });

  /* ---------- Telefono: pagina per rispondere (si apre col link del QR) ---------- */
  function phoneMode(code) {
    document.documentElement.classList.add("tel-phone-mode");
    const root = document.createElement("div");
    root.className = "tel-phone";
    document.body.append(root);
    const ME = "frugames-tel-chi";
    let pc, dc, st = null, sent = "", sentKey = "", msg = "", okMsg = "", answerCode = "", status = "prep";
    const render = () => {
      let body;
      if (status === "prep") body = `<p class="tel-wait">Preparo il collegamento…</p>`;
      else if (status === "err") body = `<p class="tel-err">${h(msg)}</p>`;
      else if (status === "pair") body = `<h2>Ultimo passo</h2><p>Sul tablet tocca <b>📷 Inquadra il telefono</b> e mostragli questo codice.</p>
          <div class="tel-qrbox">${qrSvg(ANS_PREFIX + answerCode)}</div>
          <div class="tel-actions"><button class="plain-button" type="button" data-tp="copy">📋 Copia il codice</button></div><p class="tel-say">${h(msg)}</p>`;
      else if (status === "off") body = `<h2>Scollegato</h2><p>Per ricollegarti inquadra di nuovo il QR del tablet (tocca «📱 Telefoni» e «➕ Collega un telefono»).</p>`;
      else {
        const who = localStorage.getItem(ME) || "";
        if (!st?.game) body = `<h2>✔ Collegato</h2><p>Aspetta che il presentatore apra un gioco con le risposte scritte.</p>`;
        else if (!st.players.length) body = `<h2>${h(st.game)}</h2><p>Per ora non si risponde dal telefono: aspetta il presentatore.</p>`;
        else {
          const chips = st.players.map(n => `<button class="tel-chip ${n === who ? "is-on" : ""}" type="button" data-tp="who" data-who="${h(n)}">${h(n)}</button>`).join("");
          body = `<h2>${h(st.game)}</h2>
            <div class="tel-lab">Chi sei?</div><div class="tel-chips">${chips}</div>
            ${st.open && st.turn && st.turn !== who ? `<p class="tel-q">${h(st.q)}</p><p class="tel-wait">Tocca a${/^[aeiouàèéìòù]/i.test(st.turn) ? "d" : ""} <b>${h(st.turn)}</b>…</p>
              <p class="tel-say ${msg ? "is-err" : sentKey === st.key ? "is-ok" : ""}">${msg ? h(msg) : sentKey === st.key ? h(okMsg) : ""}</p>`
            : st.open ? `<p class="tel-q">${h(st.q)}</p>${st.turn ? `<p class="tel-turn">👉 Tocca a te!</p>` : ""}
              <input class="g3-input tel-in" type="text" ${st.kind === "numero" ? 'inputmode="decimal"' : ""} autocomplete="off" data-tp-in placeholder="La tua risposta">
              <button class="plain-button confirm tel-send" type="button" data-tp="send"${who && st.players.includes(who) ? "" : " disabled"}>Invia ✔</button>
              <p class="tel-say ${msg ? "is-err" : sentKey === st.key ? "is-ok" : ""}">${msg ? h(msg) : sentKey !== st.key ? "" : st.multi ? h(okMsg || "✔ Inviata") : "✔ Inviata: «" + h(sent) + "». Puoi ancora cambiarla."}</p>`
            : `<p class="tel-wait">Aspetta la prossima domanda…</p>`}`;
        }
      }
      const inp = root.querySelector("[data-tp-in]"), keep = inp ? inp.value : null;
      root.innerHTML = `<div class="tel-phone-card"><img class="tel-logo" src="frugamesLogo.png" alt="Frugames">${body}</div>`;
      const ni = root.querySelector("[data-tp-in]");
      if (ni && keep !== null) ni.value = keep;
    };
    const fail = t => { status = "err"; msg = t; render(); };
    const clearIfMulti = () => { const i = root.querySelector("[data-tp-in]"); if (st?.multi && i) i.value = ""; };
    render();
    (async () => {
      try {
        pc = newPc();
        pc.ondatachannel = e => {
          dc = e.channel;
          dc.onopen = () => { status = "on"; msg = ""; render(); send(dc, {t: "hello"}); };
          dc.onclose = () => { status = "off"; render(); };
          dc.onmessage = ev => {
            let m; try { m = JSON.parse(ev.data); } catch { return; }
            if (m.t === "st") {
              const changed = m.key !== st?.key;
              st = m;
              if (changed) { msg = ""; if (root.querySelector("[data-tp-in]")) root.querySelector("[data-tp-in]").value = ""; }
              render();
            } else if (m.t === "ok" && m.key === st?.key) { sentKey = m.key; msg = ""; okMsg = m.msg || ""; clearIfMulti(); render(); }
            else if (m.t === "no") { msg = m.msg || "Non accettata"; sentKey = ""; clearIfMulti(); render(); }
          };
        };
        pc.onconnectionstatechange = () => { if (pc.connectionState === "failed") fail("Collegamento non riuscito: il telefono e il tablet sono sulla stessa wifi?"); };
        await pc.setRemoteDescription({type: "offer", sdp: sdpUnpack(code, "actpass")});
        await pc.setLocalDescription(await pc.createAnswer());
        await gathered(pc);
        answerCode = sdpPack(pc.localDescription.sdp);
        window.FRU_TEL_ANSWER = ANS_PREFIX + answerCode;   // per le prove
        status = "pair"; render();
      } catch { fail("Questo QR non è valido: sul tablet tocca di nuovo «➕ Collega un telefono»."); }
    })();
    root.addEventListener("click", async e => {
      const b = e.target.closest("[data-tp]");
      if (!b || b.disabled) return;
      if (b.dataset.tp === "copy") { try { await navigator.clipboard.writeText(ANS_PREFIX + answerCode); msg = "Codice copiato."; } catch { msg = "Non riesco a copiare."; } render(); }
      if (b.dataset.tp === "who") { localStorage.setItem(ME, b.dataset.who); render(); }
      if (b.dataset.tp === "send") {
        const text = root.querySelector("[data-tp-in]")?.value.trim();
        if (!text) { msg = "Scrivi la risposta"; render(); return; }
        sent = text; msg = "";
        send(dc, {t: "ans", who: localStorage.getItem(ME), text, key: st.key});
      }
    });
    root.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("[data-tp-in]")) root.querySelector('[data-tp="send"]')?.click(); });
  }
  const telHash = location.hash.match(/^#tel=(.+)$/);
  if (telHash) phoneMode(decodeURIComponent(telHash[1]));

  /* ---------- Stile ---------- */
  document.head.insertAdjacentHTML("beforeend", `<style>
    .tel-dlg .ed-dialog { width: min(560px, 100%); }
    .tel-list { display: flex; flex-direction: column; gap: 8px; margin: 10px 0; }
    .tel-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 12px; border-radius: 12px; border: 1px solid currentColor; }
    .tel-row > span:first-child { flex: 1 1 150px; min-width: 0; }
    .tel-row.is-scollegato { opacity: .6; }
    .tel-state { font-weight: 800; }
    .tel-empty, .tel-wait { opacity: .8; text-align: center; }
    .tel-steps { margin: 6px 0 10px; padding-left: 22px; line-height: 1.4; }
    .tel-qrbox { display: flex; justify-content: center; }
    .tel-qr { width: min(320px, 70vw, 50vh); height: auto; border-radius: 10px; }
    .tel-cam video { display: block; width: min(360px, 100%); margin: 0 auto; border-radius: 12px; }
    .tel-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin: 10px 0; }
    .tel-manual { margin-top: 6px; }
    .tel-manual summary { cursor: pointer; font-weight: 700; min-height: 32px; }
    .tel-paste { width: 100%; box-sizing: border-box; font-size: .9rem; resize: vertical; }
    .tel-say { min-height: 1.2em; margin: 6px 0; text-align: center; font-weight: 700; }
    .tel-say.is-err, .tel-err { color: #ff8f84; }
    .tel-say.is-ok { color: #8ff0b7; }
    .pl-tel { opacity: .9; }
    html.tel-phone-mode .app-dialog { display: none !important; }
    .tel-phone { position: fixed; inset: 0; z-index: 9000; overflow: auto; display: flex; justify-content: center; align-items: flex-start; padding: 16px; box-sizing: border-box; background: var(--bg, #241830); color: var(--text, #fff); }
    .tel-phone-card { width: min(520px, 100%); display: flex; flex-direction: column; align-items: stretch; gap: 12px; text-align: center; }
    .tel-phone h2 { margin: 4px 0; }
    .tel-logo { width: 120px; margin: 0 auto; }
    .tel-lab { font-weight: 800; opacity: .8; }
    .tel-chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
    .tel-chip { font: inherit; font-weight: 800; min-height: 44px; padding: 6px 16px; border-radius: 999px; border: 2px solid currentColor; background: transparent; color: inherit; cursor: pointer; }
    .tel-chip.is-on { background: #f6c61b; border-color: #f6c61b; color: #2a1a05; }
    .tel-turn { font-size: 1.3rem; font-weight: 900; color: #f6c61b; margin: 0; }
    .tel-q { font-size: 1.3rem; font-weight: 800; margin: 8px 0 0; }
    .tel-in { font-size: 1.6rem; text-align: center; box-sizing: border-box; }
    .tel-send { min-height: 52px; font-size: 1.2rem; }
  </style>`);
})();
