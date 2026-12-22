/* Frugames — 📱 Risposte dai telefoni (punto 64).
   Il tablet (o il PC) è il centro: mostra un QR unico per la serata (indirizzo dell'app online + stanza + chiave);
   ogni telefono lo inquadra, si apre la pagina per rispondere e si collega da solo: i dati del collegamento passano
   una volta via internet (broker MQTT pubblici, cifrati), poi tablet e telefono parlano direttamente (WebRTC, sulla wifi).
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
  // Passaggio dei dati di collegamento via internet: due «broker MQTT» pubblici e gratuiti (se uno è giù va l'altro),
  // dati cifrati con la chiave che sta solo nel QR: chi non ha il QR non li legge e non può fingersi il tablet.
  // Serve solo per collegarsi; poi le risposte passano direttamente sulla wifi.
  const BROKERS = ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
  const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const rnd = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
  const relayKey = k => crypto.subtle.importKey("raw", unb64u(k), "AES-GCM", false, ["encrypt", "decrypt"]);
  const TE = new TextEncoder(), TD = new TextDecoder();
  const mStr = s => { const b = TE.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const mPkt = (head, body) => { const len = []; let n = body.length; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n); return new Uint8Array([head, ...len, ...body]); };
  // Un collegamento MQTT 3.1.1 minimo (solo QoS 0) che si riapre da solo.
  function mqttConn(url, topic, onText, onState) {
    let ws, ping, closed = false, ok = false;
    const open = () => {
      if (closed) return;
      try { ws = new WebSocket(url, "mqtt"); } catch { setTimeout(open, 8000); return; }
      ws.binaryType = "arraybuffer";
      ws.onopen = () => ws.send(mPkt(0x10, [...mStr("MQTT"), 4, 2, 0, 60, ...mStr("fru" + rnd(9).replace(/[-_]/g, "x"))]));
      ws.onmessage = e => {
        const b = new Uint8Array(e.data);
        for (let i = 0; i < b.length;) {
          const type = b[i] & 0xF0; let j = i + 1, len = 0, mul = 1;
          do { len += (b[j] & 127) * mul; mul *= 128; } while (b[j++] & 128);
          if (type === 0x20 && b[j + 1] === 0) {
            ok = true; ws.send(mPkt(0x82, [0, 1, ...mStr(topic), 0]));
            ping = setInterval(() => { try { ws.send(new Uint8Array([0xC0, 0])); } catch {} }, 30000);
            onState();
          } else if (type === 0x30) { const tl = (b[j] << 8) | b[j + 1]; onText(TD.decode(b.slice(j + 2 + tl, j + len))); }
          i = j + len;
        }
      };
      ws.onclose = () => { ok = false; clearInterval(ping); onState(); if (!closed) setTimeout(open, 5000); };
    };
    open();
    return {get ok() { return ok; }, send: t => { if (ok) ws.send(mPkt(0x30, [...mStr(topic), ...TE.encode(t)])); }, close() { closed = true; clearInterval(ping); try { ws.close(); } catch {} }};
  }
  // Stanza: ascolta su tutti i broker; send() scrive su tutti quelli collegati (i doppioni si scartano con oid).
  function relayOpen(roomId, key, onMsg, onState) {
    const topic = "frugames/" + roomId;
    const conns = BROKERS.map(u => mqttConn(u, topic, async text => {
      try { const all = unb64u(text); onMsg(JSON.parse(TD.decode(await crypto.subtle.decrypt({name: "AES-GCM", iv: all.slice(0, 12)}, key, all.slice(12))))); }
      catch {}   // messaggi non nostri o rovinati: ignorati
    }, () => onState?.(conns.some(c => c.ok))));
    return {
      get ok() { return conns.some(c => c.ok); },
      async send(obj) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, TE.encode(JSON.stringify(obj))));
        const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
        const t = b64u(all); conns.forEach(c => c.send(t));
      },
      close() { conns.forEach(c => c.close()); }
    };
  }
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
      note: () => !brInSetup && !brSetup.tel ? "Le risposte le scrive il presentatore. Per usare i telefoni deve toccare «📱 Dai telefoni» sotto la domanda." : "",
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
  // Il tablet tiene una «stanza» (id + chiave nel QR) per tutta la serata, anche se l'app si riapre:
  // i telefoni che l'hanno inquadrata si ricollegano da soli.
  const ROOM_KEY = "frugames-tel-stanza";
  const phones = [];   // {id, pc, dc, n, who, state: "attesa" | "collegato" | "scollegato"}
  let phoneN = 0, hostLast = "", room = null, roomK = null, relay = null, relayOk = null;
  const seen = new Set();   // offerte già servite (arrivano doppie, una per broker)
  function hostState() {
    const g = curGame();
    if (!g) return {t: "st", game: area === "play" && step >= 0 ? gameTitle(mode) : "", open: false, players: [], key: ""};
    const open = !!g.open();
    return {t: "st", game: gameTitle(mode), q: g.question(), kind: g.kind, multi: !!g.multi, turn: g.turn?.() || "", note: g.note?.() || "", open, players: [...g.players()], key: `${mode}:${step}:${open ? 1 : 0}`};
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
    if (m.t === "hello" || m.t === "who") { if (m.who) p.who = String(m.who).slice(0, 60); hostLast = ""; telRefresh(); return; }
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
  function roomGet(fresh) {
    let r = null;
    try { r = JSON.parse(localStorage.getItem(ROOM_KEY)); } catch {}
    if (fresh || !r?.id || !r?.k || Date.now() - r.t > 18 * 3600e3) {
      r = {id: rnd(12), k: rnd(16), t: Date.now()};
      localStorage.setItem(ROOM_KEY, JSON.stringify(r));
    }
    return r;
  }
  async function hostStart(fresh = false) {
    relay?.close();
    room = roomGet(fresh);
    roomK = await relayKey(room.k);
    relay = relayOpen(room.id, roomK, onRelay, ok => { relayOk = ok; telRefresh(); });
    telRefresh();
  }
  async function onRelay(m) {
    if (m.t !== "offer" || typeof m.from !== "string" || !m.sdp || seen.has(m.oid) || document.documentElement.classList.contains("tel-phone-mode")) return;
    seen.add(m.oid);
    let p = phones.find(x => x.id === m.from);
    if (p) { try { p.pc.close(); } catch {} } else { p = {id: m.from, n: ++phoneN, who: ""}; phones.push(p); }
    if (m.who) p.who = String(m.who).slice(0, 60);
    const pc = p.pc = newPc();
    p.state = "attesa"; p.dc = null;
    pc.ondatachannel = e => {
      const dc = e.channel;
      p.dc = dc;
      dc.onopen = () => { if (p.pc !== pc) return; p.state = "collegato"; hostLast = ""; telRefresh(); };
      dc.onclose = () => { if (p.pc !== pc) return; p.state = "scollegato"; telRefresh(); };
      dc.onmessage = e2 => onPhoneMsg(p, e2);
    };
    pc.onconnectionstatechange = () => { if (p.pc === pc && ["failed", "closed"].includes(pc.connectionState)) { p.state = "scollegato"; telRefresh(); } };
    telRefresh();
    try {
      await pc.setRemoteDescription({type: "offer", sdp: sdpUnpack(m.sdp, "actpass")});
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      await relay.send({t: "answer", to: m.from, oid: m.oid, sdp: sdpPack(pc.localDescription.sdp)});
    } catch { p.state = "scollegato"; telRefresh(); }
  }
  // Chrome nasconde l'indirizzo vero dell'apparecchio sulla wifi (mette un nome «….local» che spesso il telefono
  // non trova) finché la pagina non ha il permesso della fotocamera: sul tablet lo chiedo una volta. Non la usa.
  async function ensureCam() {
    if (localStorage.getItem("frugames-tel-cam") || !navigator.mediaDevices?.getUserMedia) return;
    localStorage.setItem("frugames-tel-cam", "1");
    try { (await navigator.mediaDevices.getUserMedia({video: true})).getTracks().forEach(t => t.stop()); } catch {}
  }
  const roomUrl = () => room ? appUrl() + "#tel=" + room.id + "." + room.k : "";

  /* ---------- Finestra «📱 Telefoni» ---------- */
  let sayText = "", sayKind = "";
  const telSay = (t, k = "") => { sayText = t; sayKind = k; telRefresh(); };
  function telPanelHtml() {
    const url = roomUrl();
    return `<h3>📱 Risposte dai telefoni</h3>
      <p class="tel-steps">Ogni giocatore inquadra questo QR con la fotocamera del telefono (anche dalla TV) e apre il link.
        Si collega <b>una volta sola</b> per tutta la serata e per tutti i giochi; se cade, si ricollega da solo.</p>
      <div class="tel-qrbox">${url ? qrSvg(url) : `<p class="tel-wait">Preparo il codice…</p>`}</div>
      ${relayOk === false ? `<p class="tel-say is-err">⚠ Non riesco a raggiungere internet: i telefoni non possono collegarsi (internet serve solo per collegarsi, poi le risposte passano dalla wifi).</p>` : ""}
      <div class="tel-list">${phones.length ? phones.map(p => `<div class="tel-row is-${p.state}"><span>📱 ${p.who ? "<b>" + h(p.who) + "</b>" : "Telefono " + p.n}</span>
          <span class="tel-state">${{collegato: "✔ collegato", attesa: "… si collega", scollegato: "✕ scollegato"}[p.state]}</span>
          ${p.state === "scollegato" ? `<button class="plain-button" type="button" data-tel="forget" data-n="${p.n}">Togli</button>` : `<button class="plain-button" type="button" data-tel="drop" data-n="${p.n}">Scollega</button>`}</div>`).join("")
        : `<p class="tel-empty">Nessun telefono collegato.</p>`}</div>
      <p class="tel-say ${sayKind ? "is-" + sayKind : ""}" aria-live="polite">${h(sayText)}</p>
      <div class="ed-dialog-actions"><button class="plain-button" type="button" data-tel="copylink"${url ? "" : " disabled"}>📋 Copia il link</button>
        <button class="plain-button" type="button" data-tel="newroom">🔄 Nuovo QR</button><button class="plain-button" type="button" data-tel="close">Chiudi</button></div>`;
  }
  const telCount = window.telCount = () => phones.filter(p => p.state === "collegato").length;
  function telRefresh() {
    window.t5TelAuto?.();
    document.querySelectorAll("[data-tel-count]").forEach(b => { const n = telCount(); b.textContent = n ? ` (${n})` : ""; });
    const d = document.querySelector(".tel-dlg .ed-dialog");
    if (d) d.innerHTML = telPanelHtml();
  }
  async function telOpen() {
    if (document.querySelector(".tel-dlg")) return;
    if (!("RTCPeerConnection" in window) || !crypto?.subtle) { fruAlert("Questo browser non sa collegare i telefoni."); return; }
    sayText = "";
    const o = document.createElement("div");
    o.className = "ed-overlay tel-dlg";
    o.innerHTML = `<div class="ed-dialog" role="dialog" aria-modal="true" aria-label="Risposte dai telefoni"></div>`;
    document.body.append(o);
    telRefresh();
    await ensureCam();
    if (!relay) hostStart();
  }
  const telClose = () => { joinStop?.(); document.querySelector(".tel-dlg")?.remove(); };
  const bye = p => { send(p.dc, {t: "bye"}); setTimeout(() => { try { p.pc.close(); } catch {} }, 300); p.state = "scollegato"; };
  window.telOpen = telOpen;
  window.FRU_TEL_LINK = roomUrl;   // per le prove
  window.telBtn = (cls = "plain-button") => `<button class="${cls}" type="button" data-tel="open" title="Collega i telefoni dei giocatori: una volta sola, valgono per tutti i giochi" aria-label="Telefoni">📱<span class="tel-lbl"> Telefoni</span><span data-tel-count>${(n => n ? ` (${n})` : "")(telCount())}</span></button>`;

  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-tel]");
    if (!b || b.disabled || !b.dataset.tel) return;
    const p = phones.find(x => String(x.n) === b.dataset.n);
    switch (b.dataset.tel) {
      case "open": telOpen(); break;
      case "join": telJoin(); break;
      case "rejoin": joinGo(lastCode()); break;
      case "pastelink": joinGo(document.querySelector("[data-tel-paste]")?.value); break;
      case "close": telClose(); break;
      case "copylink": try { await navigator.clipboard.writeText(roomUrl()); telSay("Link copiato."); } catch { telSay("Non riesco a copiare.", "err"); } break;
      case "drop": if (p) { bye(p); telRefresh(); } break;
      case "forget": if (p) { phones.splice(phones.indexOf(p), 1); telRefresh(); } break;
      case "newroom":
        if (!await fruConfirm("Fare un QR nuovo? Tutti i telefoni si scollegano e dovranno inquadrare il QR nuovo.", {ok: "🔄 Nuovo QR"})) return;
        phones.forEach(bye); phones.length = 0; await hostStart(true); telSay("QR nuovo pronto."); break;
    }
  });
  // Il tablet riapre la stanza della serata da solo, così i telefoni si ricollegano senza rifare niente.
  if (!/^#tel=/.test(location.hash)) { try { const r = JSON.parse(localStorage.getItem(ROOM_KEY)); if (r && Date.now() - r.t < 18 * 3600e3 && "RTCPeerConnection" in window) hostStart(); } catch {} }

  /* ---------- Giocatore che usa l'app: «📱 Rispondi dal telefono» legge il QR con la fotocamera ---------- */
  // Inquadrando il QR con la fotocamera del telefono il link si apre nel browser; così invece resta nell'app.
  const LAST = "frugames-tel-ultimo";
  const lastCode = () => { try { const r = JSON.parse(localStorage.getItem(LAST)); return r && Date.now() - r.t < 18 * 3600e3 ? r.code : ""; } catch { return ""; } };
  let joinStop = null;
  async function telJoin() {
    if (document.querySelector(".tel-dlg")) return;
    if (!("RTCPeerConnection" in window) || !crypto?.subtle) { fruAlert("Questo browser non sa collegarsi."); return; }
    const o = document.createElement("div");
    o.className = "ed-overlay tel-dlg";
    o.innerHTML = `<div class="ed-dialog" role="dialog" aria-modal="true" aria-label="Rispondi dal telefono"><h3>📱 Rispondi dal telefono</h3>
        <p class="tel-steps">Inquadra il QR che il presentatore mostra sul tablet (o sulla TV): ti colleghi per tutta la serata.</p>
        <div class="tel-cam" data-tel-cam></div>
        <p class="tel-say" aria-live="polite"></p>
        ${lastCode() ? `<div class="tel-actions"><button class="plain-button confirm" type="button" data-tel="rejoin">↩ Ricollegati all'ultima partita</button></div>` : ""}
        <details class="tel-manual"><summary>Senza fotocamera</summary>
          <input class="g3-input tel-paste" type="text" data-tel-paste autocomplete="off" placeholder="Incolla il link del presentatore">
          <div class="tel-actions"><button class="plain-button" type="button" data-tel="pastelink">✔ Collegati</button></div></details>
        <div class="ed-dialog-actions"><button class="plain-button" type="button" data-tel="close">Chiudi</button></div></div>`;
    document.body.append(o);
    const say = t => { const p = o.querySelector(".tel-say"); if (p) { p.textContent = t; p.className = "tel-say is-err"; } };
    if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) { say("Qui la fotocamera non legge i QR: incolla il link del presentatore."); o.querySelector(".tel-manual").open = true; return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: "environment"}}); }
    catch { say("Fotocamera non disponibile: dai il permesso, oppure incolla il link del presentatore."); return; }
    if (!o.isConnected) { stream.getTracks().forEach(t => t.stop()); return; }
    const video = document.createElement("video");
    video.playsInline = true; video.muted = true; video.srcObject = stream;
    o.querySelector("[data-tel-cam]").append(video);
    await video.play().catch(() => {});
    const det = new BarcodeDetector({formats: ["qr_code"]});
    let on = true;
    joinStop = () => { on = false; stream.getTracks().forEach(t => t.stop()); joinStop = null; };
    while (on) {
      try { const v = (await det.detect(video)).map(c => c.rawValue).find(x => /#tel=/.test(x)); if (v) { joinGo(v); return; } } catch {}
      await new Promise(r => setTimeout(r, 250));
    }
  }
  function joinGo(text) {
    const m = String(text || "").match(/(?:#tel=)?([\w-]{6,})\.([\w-]{16,})\s*$/);
    if (!m) { const p = document.querySelector(".tel-dlg .tel-say"); if (p) { p.textContent = "Questo non è il link di una partita di Frugames."; p.className = "tel-say is-err"; } return; }
    telClose();
    relay?.close(); relay = null;   // questo apparecchio adesso è un giocatore, non il centro
    history.replaceState(null, "", location.pathname + location.search + "#tel=" + m[1] + "." + m[2]);
    phoneMode(m[1] + "." + m[2]);
  }

  /* ---------- Telefono: pagina per rispondere (si apre col link del QR) ---------- */
  function phoneMode(code) {
    document.documentElement.classList.add("tel-phone-mode");
    const root = document.createElement("div");
    root.className = "tel-phone";
    document.body.append(root);
    const ME = "frugames-tel-chi", ID = "frugames-tel-id";
    localStorage.setItem(LAST, JSON.stringify({code, t: Date.now()}));
    const [roomId, k] = String(code).split(".");
    if (!localStorage.getItem(ID)) localStorage.setItem(ID, rnd(9));
    const myId = localStorage.getItem(ID);
    let pc, dc, key, conn, oid = "", st = null, sent = "", sentKey = "", msg = "", okMsg = "", status = "prep", tries = 0, retryT = 0, stopped = false;
    const render = () => {
      let body;
      if (status === "prep" || status === "re") body = `<h2>${status === "re" ? "Ricollegamento…" : "Collegamento…"}</h2><p class="tel-wait">Mi collego al tablet${tries > 2 ? " (provo ancora)" : ""}…</p>
          ${tries > 2 ? `<p>Controlla che il telefono sia sulla <b>stessa wifi</b> del tablet (o sul suo hotspot), con internet, e che sul tablet Frugames sia aperto.</p>` : ""}`;
      else if (status === "err") body = `<p class="tel-err">${h(msg)}</p>`;
      else if (status === "bye") body = `<h2>Scollegato</h2><p>Il presentatore ti ha scollegato. Per tornare inquadra di nuovo il QR del tablet.</p>`;
      else {
        const who = localStorage.getItem(ME) || "";
        if (!st?.game) body = `<h2>✔ Collegato</h2><p>Resti collegato per tutta la serata: tieni aperta questa pagina. Quando un gioco con le risposte scritte comincia, qui compare la domanda.</p>`;
        else if (!st.players.length) body = `<h2>${h(st.game)}</h2><p>${h(st.note || "Per ora non si risponde dal telefono: aspetta il presentatore.")}</p>`;
        else {
          const me = st.players.includes(who), wait = !!st.turn && st.turn !== who;
          const chips = st.players.map(n => `<button class="tel-chip ${n === who ? "is-on" : ""}" type="button" data-tp="who" data-who="${h(n)}">${h(n)}</button>`).join("");
          body = `<h2>${h(st.game)}</h2>
            <div class="tel-lab">Chi sei?</div><div class="tel-chips">${chips}</div>
            ${st.open ? `<p class="tel-q">${h(st.q)}</p>${!me ? `<p class="tel-turn">👆 Tocca il tuo nome qui sopra per rispondere</p>`
                : wait ? `<p class="tel-wait">Tocca a${/^[aeiouàèéìòù]/i.test(st.turn) ? "d" : ""} <b>${h(st.turn)}</b>… intanto puoi preparare la risposta.</p>`
                : st.turn ? `<p class="tel-turn">👉 Tocca a te!</p>` : ""}
              <input class="g3-input tel-in" type="text" ${st.kind === "numero" ? 'inputmode="decimal"' : ""} autocomplete="off" data-tp-in placeholder="La tua risposta">
              <button class="plain-button confirm tel-send" type="button" data-tp="send"${me && !wait ? "" : " disabled"}>Invia ✔</button>
              <p class="tel-say ${msg ? "is-err" : sentKey === st.key ? "is-ok" : ""}">${msg ? h(msg) : sentKey !== st.key ? "" : st.multi ? h(okMsg || "✔ Inviata") : "✔ Inviata: «" + h(sent) + "». Puoi ancora cambiarla."}</p>`
            : `<p class="tel-wait">Aspetta la prossima domanda…</p>`}`;
        }
      }
      const inp = root.querySelector("[data-tp-in]"), fresh = document.createElement("div");
      fresh.innerHTML = `<div class="tel-phone-card"><img class="tel-logo" src="frugamesLogo.png" alt="Frugames">${body}
        <div class="tel-actions tel-exit"><button class="plain-button" type="button" data-tp="exit">← Esci dalla partita</button></div></div>`;
      // Il campo in cui si scrive resta lo stesso elemento: così la tastiera del telefono non si chiude.
      const ni = fresh.querySelector("[data-tp-in]");
      if (!inp || !ni) { root.replaceChildren(...fresh.children); return; }
      const kids = [...ni.parentElement.children], at = kids.indexOf(ni);
      for (const k of [...inp.parentElement.children]) if (k !== inp) k.remove();
      inp.before(...kids.slice(0, at)); inp.after(...kids.slice(at + 1));
    };
    // Schermo sempre acceso: se il telefono si spegne il collegamento può cadere (poi si ricollega da solo).
    let lock = null;
    const keepAwake = async () => { try { if (!lock && document.visibilityState === "visible" && status === "on") { lock = await navigator.wakeLock?.request("screen"); lock?.addEventListener("release", () => { lock = null; }); } } catch {} };
    const clearIfMulti = () => { const i = root.querySelector("[data-tp-in]"); if (st?.multi && i) i.value = ""; };
    const later = ms => { clearTimeout(retryT); if (!stopped) retryT = setTimeout(connect, ms); };
    // Il telefono propone il collegamento (via internet, cifrato con la chiave del QR) e riprova finché non riesce.
    async function connect() {
      if (stopped || dc?.readyState === "open") return;
      tries++;
      if (status !== "on") render();
      try { pc?.close(); } catch {}
      const mine = pc = newPc(), ch = mine.createDataChannel("frugames");
      ch.onopen = () => { if (pc !== mine) return; dc = ch; clearTimeout(retryT); tries = 0; status = "on"; msg = ""; render(); send(dc, {t: "hello", who: localStorage.getItem(ME) || ""}); keepAwake(); };
      ch.onclose = () => { if (pc !== mine || stopped) return; status = "re"; render(); later(1500); };
      ch.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === "st") {
          const changed = m.key !== st?.key;
          st = m;
          if (changed) { msg = ""; if (root.querySelector("[data-tp-in]")) root.querySelector("[data-tp-in]").value = ""; }
          render();
        } else if (m.t === "ok" && m.key === st?.key) { sentKey = m.key; msg = ""; okMsg = m.msg || ""; clearIfMulti(); render(); }
        else if (m.t === "no") { msg = m.msg || "Non accettata"; sentKey = ""; clearIfMulti(); render(); }
        else if (m.t === "bye") { stopped = true; clearTimeout(retryT); status = "bye"; render(); }
      };
      mine.onconnectionstatechange = () => { if (pc === mine && mine.connectionState === "failed" && status !== "on") later(1000); };
      try {
        await mine.setLocalDescription(await mine.createOffer());
        await gathered(mine);
        if (pc !== mine) return;
        oid = rnd(6);
        await conn.send({t: "offer", from: myId, oid, who: localStorage.getItem(ME) || "", sdp: sdpPack(mine.localDescription.sdp)});
      } catch {}
      later(Math.min(20000, 8000 + tries * 2000));   // nessuna risposta in tempo: si riprova
    }
    render();
    (async () => {
      try { key = await relayKey(k); } catch { status = "err"; msg = "Questo QR non è valido: inquadra di nuovo quello sul tablet."; render(); return; }
      let started = false;
      conn = relayOpen(roomId, key, async m => {
        if (m.t !== "answer" || m.to !== myId || m.oid !== oid || pc?.signalingState !== "have-local-offer") return;
        try { await pc.setRemoteDescription({type: "answer", sdp: sdpUnpack(m.sdp, "active")}); } catch {}
      }, ok => { if (ok && !started) { started = true; connect(); } });
      setTimeout(() => { if (!started) { started = true; connect(); } }, 8000);
    })();
    document.addEventListener("visibilitychange", () => { keepAwake(); if (document.visibilityState === "visible" && status === "re") connect(); });
    root.addEventListener("click", async e => {
      const b = e.target.closest("[data-tp]");
      if (!b || b.disabled) return;
      if (b.dataset.tp === "exit") {
        if (!await fruConfirm("Uscire dalla partita? Il telefono si scollega dal tablet.", {ok: "Esci"})) return;
        stopped = true; clearTimeout(retryT); try { pc?.close(); } catch {} conn?.close();
        localStorage.removeItem(LAST);
        location.replace(location.pathname + location.search);
        return;
      }
      if (b.dataset.tp === "who") { localStorage.setItem(ME, b.dataset.who); send(dc, {t: "who", who: b.dataset.who}); render(); }
      if (b.dataset.tp === "send") {
        const text = root.querySelector("[data-tp-in]")?.value.trim();
        if (!text) { msg = "Scrivi la risposta"; render(); return; }
        sent = text; msg = "";
        send(dc, {t: "ans", who: localStorage.getItem(ME), text, key: st.key});
      }
    });
    root.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("[data-tp-in]")) root.querySelector('[data-tp="send"]')?.click(); });
  }
  // Menù già disegnato prima che questo file fosse caricato: aggiungo il pulsante.
  document.querySelectorAll(".mode-box").forEach(b => { if (!b.querySelector("[data-tel]")) b.insertAdjacentHTML("beforeend", window.telBtn("mode-toggle")); });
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
    .tel-steps { margin: 6px 0 10px; line-height: 1.4; text-align: center; }
    .tel-qrbox { display: flex; justify-content: center; }
    .tel-cam video { display: block; width: min(360px, 100%); max-height: 45vh; object-fit: cover; margin: 0 auto; border-radius: 12px; }
    .tel-manual summary { cursor: pointer; font-weight: 700; min-height: 40px; }
    .tel-paste { width: 100%; box-sizing: border-box; margin-top: 6px; }
    .tel-exit { margin-top: 18px; opacity: .85; }
    .landing-join { display: flex; justify-content: center; margin-top: 14px; }
    .landing-join .pill-btn { min-height: 44px; }
    .tel-qr { width: min(320px, 70vw, 50vh); height: auto; border-radius: 10px; }
    .tel-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin: 10px 0; }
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
