// Photo admin API for admin.littlepapillon.ca (served at /api/photos).
//
// Every photo list on the site sits between markers in the HTML, e.g.
//   <!-- photos:art --> ... <img> lines ... <!-- /photos:art -->
// Saving rewrites that block and commits it (plus new/removed image files) to GitHub
// in a single commit. Netlify then redeploys the site automatically.
//
// Netlify environment variables:
//   ADMIN_PASSWORD   password the client signs in with (required)
//   GITHUB_TOKEN     fine-grained token, this repo only, "Contents: Read and write" (required)
//   GITHUB_REPO      optional, default "forgoodinitiative/littlepapillon"
//   GITHUB_BRANCH    optional, default "main"
//   SESSION_SECRET   optional; by default derived from the password + token

import crypto from "node:crypto";

export const config = { path: "/api/photos" };

const GROUPS = [
  { id: "home", label: "Home page slideshow", page: "/", file: "index.html", dir: "images/home/", prefix: "",
    alt: "Children playing at Little Papillon Childcare" },
  { id: "about", label: "About Us photo", page: "/about", file: "about.html", dir: "images/", prefix: "about",
    alt: "Little Papillon's lead educator", single: true },
  { id: "math", label: "Programs: Mathematics", page: "/programs", file: "programs.html", dir: "images/programs/", prefix: "math-",
    alt: "Mathematics at Little Papillon" },
  { id: "art", label: "Programs: Art Exploration", page: "/programs", file: "programs.html", dir: "images/programs/", prefix: "art-",
    alt: "Art Exploration at Little Papillon" },
  { id: "drama", label: "Programs: Dramatic Play", page: "/programs", file: "programs.html", dir: "images/programs/", prefix: "drama-",
    alt: "Dramatic Play at Little Papillon" },
  { id: "cooking", label: "Programs: Cooking Activities", page: "/programs", file: "programs.html", dir: "images/programs/", prefix: "cooking-",
    alt: "Cooking Activities at Little Papillon" },
];
const ALL_PAGES = ["index.html", "about.html", "offerings.html", "programs.html", "contact.html"];
const MAX_PHOTOS = 30;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const SESSION_DAYS = 30;
const COOKIE = "lp_admin";

const env = (k, d) => process.env[k] || d;
const REPO = () => env("GITHUB_REPO", "forgoodinitiative/littlepapillon");
const BRANCH = () => env("GITHUB_BRANCH", "main");

// ---------- helpers ----------

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

const sessionKey = () =>
  env("SESSION_SECRET") ||
  crypto.createHash("sha256").update(`${env("ADMIN_PASSWORD", "")}\n${env("GITHUB_TOKEN", "")}`).digest("hex");

const sign = (exp) => crypto.createHmac("sha256", sessionKey()).update(String(exp)).digest("base64url");

const safeEqual = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

function isAuthed(req) {
  const m = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  return Number(exp) > Date.now() && !!sig && safeEqual(sig, sign(exp));
}

const cookie = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/api/photos; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO()}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${env("GITHUB_TOKEN")}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "littlepapillon-admin",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) {
    const err = new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function readFile(path, ref) {
  const f = await gh(`/contents/${path}?ref=${ref}`);
  return Buffer.from(f.content, "base64").toString("utf8");
}

const blockRe = (id) => new RegExp(`(<!-- photos:${id} -->)([\\s\\S]*?)(<!-- /photos:${id} -->)`);

function photosIn(html, group) {
  const m = html.match(blockRe(group.id));
  if (!m) throw new Error(`Markers for "${group.id}" are missing from ${group.file}`);
  return [...m[2].matchAll(/src="\/([^"]+)"/g)].map((x) => x[1]);
}

function renderBlock(group, paths) {
  if (group.single) return `<img class="about-img reveal" src="/${paths[0]}" alt="${group.alt}">`;
  const lines = paths.map(
    (p, i) => `      <img class="slide" src="/${p}" alt="${group.alt}" loading="${i ? "lazy" : "eager"}">`
  );
  return `\n${lines.join("\n")}\n      `;
}

// ---------- actions ----------

async function list() {
  const head = (await gh(`/git/ref/heads/${BRANCH()}`)).object.sha;
  const files = {};
  for (const f of new Set(GROUPS.map((g) => g.file))) files[f] = await readFile(f, head);
  return json({
    groups: GROUPS.map((g) => ({
      id: g.id, label: g.label, page: g.page, single: !!g.single,
      photos: photosIn(files[g.file], g).map((p) => "/" + p),
    })),
  });
}

async function upload(body) {
  const data = String(body.data || "");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 100 || bytes.length > MAX_UPLOAD_BYTES) return json({ error: "Photo is empty or too large." }, 400);
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return json({ error: "Photo must be a JPEG." }, 400);
  const blob = await gh(`/git/blobs`, { method: "POST", body: JSON.stringify({ content: data, encoding: "base64" }) });
  return json({ sha: blob.sha });
}

async function save(body) {
  const group = GROUPS.find((g) => g.id === body.group);
  if (!group) return json({ error: "Unknown photo group." }, 400);
  const items = Array.isArray(body.items) ? body.items : [];
  if (group.single ? items.length !== 1 : items.length < 1 || items.length > MAX_PHOTOS)
    return json({ error: group.single ? "This spot needs exactly one photo." : `Keep between 1 and ${MAX_PHOTOS} photos.` }, 400);

  // Retry if someone else committed in between (ref update is not forced).
  for (let attempt = 0; attempt < 3; attempt++) {
    const head = (await gh(`/git/ref/heads/${BRANCH()}`)).object.sha;
    const baseTree = (await gh(`/git/commits/${head}`)).tree.sha;
    const existing = new Set((await gh(`/git/trees/${baseTree}?recursive=1`)).tree.map((t) => t.path));

    const html = await readFile(group.file, head);
    const current = photosIn(html, group);
    const stamp = Date.now().toString(36);
    const tree = [];
    const paths = [];

    items.forEach((it, i) => {
      if (typeof it?.sha === "string" && /^[0-9a-f]{40}$/.test(it.sha)) {
        // e.g. images/programs/art-m4x2k1-3.jpg, images/home/m4x2k1-1.jpg, images/about-m4x2k1-1.jpg
        const sep = group.prefix && !group.prefix.endsWith("-") ? "-" : "";
        const path = `${group.dir}${group.prefix}${sep}${stamp}-${i + 1}.jpg`;
        tree.push({ path, mode: "100644", type: "blob", sha: it.sha });
        paths.push(path);
      } else {
        const src = String(it?.src || "").replace(/^\//, "");
        // Only photos already in this group may be kept, so nothing else can be written into the HTML.
        if (!current.includes(src)) throw Object.assign(new Error(`Unknown photo: ${src}`), { status: 400 });
        paths.push(src);
      }
    });

    const changed = { [group.file]: html.replace(blockRe(group.id), (_, a, __, c) => a + renderBlock(group, paths) + c) };

    // The first home photo is the preview image when the site is shared (og:image).
    if (group.id === "home") {
      for (const f of ALL_PAGES) {
        const src = changed[f] ?? (existing.has(f) ? await readFile(f, head) : null);
        if (src == null) continue;
        const out = src.replace(/(<meta property="og:image" content="https?:\/\/[^/"]+\/)[^"]*(")/, `$1${paths[0]}$2`);
        if (out !== src) changed[f] = out;
      }
    }

    for (const [path, content] of Object.entries(changed)) tree.push({ path, mode: "100644", type: "blob", content });

    // Delete this group's image files that are no longer used.
    for (const old of current) {
      if (!paths.includes(old) && old.startsWith(group.dir + group.prefix) && existing.has(old))
        tree.push({ path: old, mode: "100644", type: "blob", sha: null });
    }

    const newTree = await gh(`/git/trees`, { method: "POST", body: JSON.stringify({ base_tree: baseTree, tree }) });
    const commit = await gh(`/git/commits`, {
      method: "POST",
      body: JSON.stringify({ message: `Update photos: ${group.label} (via admin)`, tree: newTree.sha, parents: [head] }),
    });
    try {
      await gh(`/git/refs/heads/${BRANCH()}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false }) });
      return json({ ok: true, photos: paths.map((p) => "/" + p) });
    } catch (e) {
      if (e.status !== 422 || attempt === 2) throw e;
    }
  }
}

// ---------- entry ----------

export default async (req) => {
  if (!env("ADMIN_PASSWORD") || !env("GITHUB_TOKEN"))
    return json({ error: "Admin is not set up yet (ADMIN_PASSWORD / GITHUB_TOKEN missing in Netlify)." }, 500);

  try {
    if (req.method === "GET") return isAuthed(req) ? await list() : json({ error: "Please sign in." }, 401);
    if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

    // JSON-only + SameSite=Strict cookie keeps other sites from posting here.
    if (!(req.headers.get("content-type") || "").includes("application/json"))
      return json({ error: "Bad request." }, 400);
    const body = await req.json().catch(() => ({}));

    if (body.action === "login") {
      if (!safeEqual(body.password || "", env("ADMIN_PASSWORD"))) {
        await new Promise((r) => setTimeout(r, 1200)); // slow down guessing
        return json({ error: "Wrong password." }, 401);
      }
      const exp = Date.now() + SESSION_DAYS * 864e5;
      return json({ ok: true }, 200, { "Set-Cookie": cookie(`${exp}.${sign(exp)}`, SESSION_DAYS * 86400) });
    }
    if (body.action === "logout") return json({ ok: true }, 200, { "Set-Cookie": cookie("", 0) });

    if (!isAuthed(req)) return json({ error: "Please sign in." }, 401);
    if (body.action === "upload") return await upload(body);
    if (body.action === "save") return await save(body);
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: e.status === 400 ? e.message : "Something went wrong saving. Please try again." }, e.status === 400 ? 400 : 500);
  }
};
