// Photo admin. Talks to netlify/functions/photos.mjs at /api/photos.
const API = "/api/photos";
const MAX_SIDE = 1600;   // longest side in px after resizing
const QUALITY = 0.82;    // JPEG quality

const $ = (s) => document.querySelector(s);
const picker = $("#picker");
let groups = [];          // [{id,label,page,single,photos:[...], items:[...], saving}]
const previews = {};      // path -> object URL, for photos saved but not yet deployed

// ---------- API ----------
async function api(method, body) {
  const res = await fetch(API, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong."), { status: res.status });
  return data;
}

// ---------- boot / login ----------
async function boot() {
  try {
    const data = await api("GET");
    groups = data.groups.map((g) => ({ ...g, items: g.photos.map((src) => ({ src })) }));
    $("#login").hidden = true;
    $("#app").hidden = false;
    $("#logout").hidden = false;
    $("#boot-msg").hidden = true;
    render();
  } catch (e) {
    $("#boot-msg").hidden = e.status === 401;
    if (e.status === 401) {
      $("#login").hidden = false;
      $("#pw").focus();
    } else {
      $("#boot-msg").className = "msg center err";
      $("#boot-msg").textContent = e.message;
    }
  }
}

$("#login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#login-msg");
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  msg.className = "msg";
  msg.textContent = "Checking…";
  try {
    await api("POST", { action: "login", password: $("#pw").value });
    msg.textContent = "";
    $("#pw").value = "";
    await boot();
  } catch (err) {
    msg.className = "msg err";
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

$("#logout").addEventListener("click", async () => {
  if (isDirty() && !confirm("You have unsaved changes. Sign out anyway?")) return;
  await api("POST", { action: "logout" }).catch(() => {});
  location.reload();
});

// ---------- images ----------
function pickFiles(multiple) {
  return new Promise((resolve) => {
    picker.multiple = multiple;
    picker.value = "";
    picker.onchange = () => resolve([...picker.files]);
    picker.click();
  });
}

async function shrink(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`"${file.name}" can't be opened. Please choose a JPG or PNG photo.`);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", QUALITY));
  return { blob, preview: URL.createObjectURL(blob) };
}

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });

// ---------- state ----------
const isNew = (it) => !!it.blob;
const groupDirty = (g) =>
  g.items.length !== g.photos.length || g.items.some((it, i) => isNew(it) || it.src !== g.photos[i]);
const isDirty = () => groups.some(groupDirty);

window.addEventListener("beforeunload", (e) => {
  if (isDirty()) { e.preventDefault(); e.returnValue = ""; }
});

async function addPhotos(g, files, replaceIndex) {
  if (!files.length) return;
  setStatus(g, "Preparing photos…");
  try {
    const shrunk = [];
    for (const f of files) shrunk.push(await shrink(f));
    if (replaceIndex != null) g.items[replaceIndex] = shrunk[0];
    else g.items.push(...shrunk);
    setStatus(g, "");
  } catch (e) {
    setStatus(g, e.message, "err");
  }
  render();
}

async function saveGroup(g) {
  g.saving = true;
  render();
  try {
    const items = [];
    const fresh = g.items.filter(isNew);
    let n = 0;
    for (const it of g.items) {
      if (isNew(it)) {
        setStatus(g, `Uploading photo ${++n} of ${fresh.length}…`);
        it.sha ||= (await api("POST", { action: "upload", data: await toBase64(it.blob) })).sha;
        items.push({ sha: it.sha });
      } else items.push({ src: it.src });
    }
    setStatus(g, "Saving…");
    const res = await api("POST", { action: "save", group: g.id, items });
    // Keep showing the local copies until Netlify has deployed the new files.
    res.photos.forEach((src, i) => { if (isNew(g.items[i])) previews[src] = g.items[i].preview; });
    g.photos = res.photos;
    g.items = res.photos.map((src) => ({ src }));
    g.saving = false;
    render();
    setStatus(g, "Saved! The website updates in about a minute.", "ok");
  } catch (e) {
    g.saving = false;
    render();
    setStatus(g, e.status === 401 ? "You were signed out. Reload the page and sign in again." : e.message, "err");
  }
}

// ---------- render ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, "");
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
}

function setStatus(g, text, kind = "") {
  g.status = { text, kind };
  const m = document.querySelector(`[data-status="${g.id}"]`);
  if (m) { m.textContent = text; m.className = `msg ${kind}`; }
}

function tile(g, it, i) {
  const last = g.items.length - 1;
  const move = (d) => { [g.items[i], g.items[i + d]] = [g.items[i + d], g.items[i]]; render(); };
  const src = it.preview || previews[it.src] || it.src;
  const busy = g.saving;
  return el("div", { class: `tile${isNew(it) ? " new" : ""}` },
    el("img", { class: "ph", src, alt: `Photo ${i + 1}`, loading: "lazy" }),
    g.single ? "" : el("span", { class: "num" }, String(i + 1)),
    isNew(it) ? el("span", { class: "badge" }, "New") : "",
    el("div", { class: "tools" },
      g.single ? "" : el("button", { "aria-label": "Move earlier", disabled: busy || i === 0, onclick: () => move(-1) }, "◀"),
      el("button", { disabled: busy, onclick: async () => addPhotos(g, (await pickFiles(false)).slice(0, 1), i) }, "Replace"),
      g.single ? "" : el("button", { "aria-label": "Move later", disabled: busy || i === last, onclick: () => move(1) }, "▶"),
      g.single ? "" : el("button", {
        class: "del", "aria-label": "Remove photo", disabled: busy || g.items.length === 1,
        onclick: () => { g.items.splice(i, 1); render(); },
      }, "✕"),
    ),
  );
}

function render() {
  const root = $("#groups");
  root.replaceChildren(...groups.map((g) => {
    const dirty = groupDirty(g);
    return el("section", { class: "panel group" },
      el("div", { class: "group-head" },
        el("h2", {}, g.label),
        el("a", { href: g.page, target: "_blank", rel: "noopener" }, "See page ↗"),
        g.single ? "" : el("span", { class: "count" }, `${g.items.length} photo${g.items.length === 1 ? "" : "s"}`),
      ),
      el("div", { class: `grid${g.single ? " single" : ""}` },
        ...g.items.map((it, i) => tile(g, it, i)),
        g.single ? "" : el("button", {
          class: "add", disabled: g.saving,
          onclick: async () => { const f = await pickFiles(true); if (f.length) addPhotos(g, f); },
        }, el("span", {}, "+"), "Add photos"),
      ),
      el("div", { class: "actions" },
        el("button", { class: "btn primary", disabled: !dirty || g.saving, onclick: () => saveGroup(g) }, g.saving ? "Saving…" : "Save"),
        dirty && !g.saving ? el("button", {
          class: "btn", onclick: () => { g.items = g.photos.map((src) => ({ src })); setStatus(g, ""); render(); },
        }, "Undo changes") : "",
        el("p", { class: `msg ${g.status?.kind || ""}`, "data-status": g.id, role: "status" }, g.status?.text || ""),
      ),
    );
  }));
}

boot();
