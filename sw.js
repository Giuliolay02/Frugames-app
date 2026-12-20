/* Frugames — "motore" dell'app installata (service worker).
   1) Tiene una copia dei file dell'app, così Frugames si apre anche senza internet.
   2) Sul tablet non c'è il server del PC: i quiz (cartelle quiz/ e test/) stanno nella memoria del
      tablet (IndexedDB) e qui si risponde alle stesse richieste a cui risponde server.ps1 sul PC
      (/__list, /__dirs, /__write, /__delete, /__all e i file dentro quiz/ e test/).
   Va registrato solo fuori dal PC (vedi app.js). Cambia VERSION quando cambi i file dell'app. */
const VERSION = "frugames-2026-12-20-1535";
const SHELL = ["./", "index.html", "editor.js", "sessione.js", "app.js", "telefoni.js", "presentatore.html", "frugamesLogo.png",
  "manifest.webmanifest", "VERSIONI.txt", "icone/icona-180.png", "icone/icona-192.png", "icone/icona-512.png", "icone/icona-maskable-512.png"];
const BASE = new URL(self.registration.scope).pathname;
const TYPES = {txt: "text/plain; charset=utf-8", json: "application/json; charset=utf-8", html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm"};
const WRITABLE = /\.(txt|json|html?|png|jpe?g|gif|webp|mp3|m4a|wav|ogg|mp4|webm)$/i;
const typeOf = path => TYPES[(path.split(".").pop() || "").toLowerCase()] || "application/octet-stream";
const sortIt = list => list.sort((a, b) => a.localeCompare(b, "it", {sensitivity: "base", numeric: false}));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/* ---------- Memoria dei quiz (IndexedDB: percorso -> Blob) ---------- */
let dbPromise = null;
function db() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open("frugames", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}
async function store(mode, work) {
  const tx = (await db()).transaction("files", mode), st = tx.objectStore("files");
  return new Promise((resolve, reject) => {
    const req = work(st);
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
const getFile = path => store("readonly", st => st.get(path));
const putFile = (path, blob) => store("readwrite", st => st.put(blob, path));
const delFile = path => store("readwrite", st => st.delete(path));
const allPaths = () => store("readonly", st => st.getAllKeys());

const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {"Content-Type": TYPES.json, "Cache-Control": "no-store"}});
const okPath = p => /^(quiz|test)\//.test(p) && !/(^|\/)\.\.(\/|$)/.test(p);
function relPath(url) {
  let p = url.pathname;
  try { p = decodeURIComponent(p); } catch {}
  return p.startsWith(BASE) ? p.slice(BASE.length) : p.replace(/^\/+/, "");
}

async function api(name, url, request) {
  try {
    const dir = (url.searchParams.get("dir") || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (name === "__list" || name === "__dirs") {
      const prefix = dir + "/", names = new Set();
      for (const p of await allPaths()) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length), slash = rest.indexOf("/");
        if (name === "__list" && slash < 0 && !/^(_|TEMPLATE)/.test(rest)) names.add(rest);
        if (name === "__dirs" && slash > 0 && !rest.startsWith("_")) names.add(rest.slice(0, slash));
      }
      return json(sortIt([...names]));
    }
    if (name === "__all") return json(sortIt((await allPaths()).filter(okPath)));
    const path = (url.searchParams.get("path") || "").replace(/\\/g, "/").replace(/^\/+/, "");
    // Come server.ps1: solo l'app stessa (header X-Frugames) può salvare o cancellare, non un modulo di un altro sito.
    if (request.method !== "POST" || request.mode === "navigate" || request.headers.get("X-Frugames") !== "1"
      || !okPath(path) || !WRITABLE.test(path)) return json({ok: false, error: "percorso non permesso"}, 403);
    if (name === "__write") {
      const data = await request.arrayBuffer();
      await putFile(path, new Blob([data], {type: typeOf(path)}));
    } else await delFile(path);
    return json({ok: true});
  } catch (error) {
    return json({ok: false, error: String(error?.message || error)}, 500);
  }
}

async function quizFile(path) {
  try {
    const blob = await getFile(path);
    // "sandbox": un file .html dei quiz aperto come pagina non può eseguire codice (il gioco lo legge lo stesso).
    if (blob) return new Response(blob, {headers: {"Content-Type": typeOf(path), "Cache-Control": "no-store",
      "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff"}});
  } catch {}
  return new Response("Non trovato", {status: 404, headers: {"Content-Type": TYPES.txt}});
}

/* File dell'app: prima da internet (così gli aggiornamenti arrivano), se non c'è rete dalla copia. */
async function shell(request) {
  const cache = await caches.open(VERSION);
  try {
    const res = await Promise.race([
      fetch(request, {cache: "no-store"}),
      new Promise((_, reject) => setTimeout(() => reject(new Error("rete lenta")), 4000))
    ]);
    if (res.ok) cache.put(request, res.clone());
    return res;
  } catch {
    const hit = await cache.match(request, {ignoreSearch: true}) || (request.mode === "navigate" ? await cache.match("./") : null);
    return hit || new Response("Frugames non raggiungibile: serve internet la prima volta.", {status: 503, headers: {"Content-Type": TYPES.txt}});
  }
}

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  const last = url.pathname.split("/").pop();
  if (/^__(list|dirs|write|delete|all)$/.test(last)) { event.respondWith(api(last, url, event.request)); return; }
  const rel = relPath(url);
  if (okPath(rel)) { event.respondWith(quizFile(rel)); return; }
  if (event.request.method === "GET") event.respondWith(shell(event.request));
});
