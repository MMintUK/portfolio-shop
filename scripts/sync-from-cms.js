#!/usr/bin/env node
/**
 * Pulls the published products and projects from the admin (admin.mmint.uk)
 * and writes them as the Markdown files the site already builds from:
 *
 *   products/<slug>.md   projects/<slug>.md
 *
 * Images, videos and video preview GIFs they use are downloaded into
 * assets/uploads/ (only when missing or changed), so pages, URLs and the
 * image pipeline stay exactly as before.
 *
 * Runs automatically before `npm run build`. Run it on its own with
 * `npm run sync`.
 *
 * Settings (environment variables, all optional):
 *   CMS_URL=https://admin.mmint.uk   where the admin lives
 *   SKIP_CMS_SYNC=1                  build from the files already in the folder
 *   CMS_SYNC_STRICT=1                stop the build if the admin can't be reached
 *                                    (otherwise the existing files are kept and
 *                                    the build carries on with a warning)
 *
 * The admin is the place to edit content now: the Markdown files in
 * products/ and projects/ are replaced on every sync.
 */
const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");

const ROOT = path.resolve(__dirname, "..");
const CMS_URL = (process.env.CMS_URL || "https://admin.mmint.uk").replace(/\/$/, "");
const UPLOADS = "assets/uploads";
const GIFS = "assets/uploads/gifs";
const MARKER = "# Generated from the admin (admin.mmint.uk). Edit it there: this file is replaced on every build.";

// ---------- fetching ----------
async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

async function getAll(collection, depth) {
  const docs = [];
  for (let page = 1; ; page++) {
    const data = await getJson(`${CMS_URL}/api/${collection}?depth=${depth}&limit=100&page=${page}&sort=createdAt`);
    docs.push(...data.docs);
    if (!data.hasNextPage) return docs;
  }
}

// ---------- media ----------
const downloads = new Map(); // site path -> media doc

function mediaPath(media, folder = UPLOADS) {
  if (!media || typeof media !== "object" || !media.filename) return undefined;
  const sitePath = `/${folder}/${media.filename}`;
  downloads.set(sitePath, media);
  return sitePath;
}

async function downloadMedia() {
  let fetched = 0;
  for (const [sitePath, media] of downloads) {
    const file = path.join(ROOT, sitePath);
    // Only fetch files the site doesn't have yet. The admin keeps its own (re-encoded)
    // copies of images, so comparing sizes would swap the originals for those.
    if (fs.existsSync(file)) continue;
    const url = /^https?:/.test(media.url || "") ? media.url : `${CMS_URL}${media.url || `/api/media/file/${encodeURIComponent(media.filename)}`}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not download ${media.filename} (${res.status})`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.part`;
    fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    fs.renameSync(tmp, file);
    fetched++;
    console.log(`  downloaded ${sitePath}`);
  }
  return fetched;
}

// ---------- rich text (Lexical JSON) to HTML ----------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function textNode(node) {
  let html = esc(node.text || "");
  const f = node.format || 0;
  if (f & 16) html = `<code>${html}</code>`;
  if (f & 1) html = `<strong>${html}</strong>`;
  if (f & 2) html = `<em>${html}</em>`;
  if (f & 4) html = `<s>${html}</s>`;
  if (f & 8) html = `<u>${html}</u>`;
  if (f & 32) html = `<sub>${html}</sub>`;
  if (f & 64) html = `<sup>${html}</sup>`;
  return html;
}

function lexicalToHtml(nodes) {
  return (nodes || [])
    .map((node) => {
      const inner = () => lexicalToHtml(node.children);
      switch (node.type) {
        case "text":
          return textNode(node);
        case "linebreak":
          return "<br>";
        case "tab":
          return "\t";
        case "paragraph":
          return node.children && node.children.length ? `<p>${inner()}</p>` : "";
        case "heading":
          return `<${node.tag}>${inner()}</${node.tag}>`;
        case "quote":
          return `<blockquote>${inner()}</blockquote>`;
        case "list":
          return `<${node.tag || (node.listType === "number" ? "ol" : "ul")}>${inner()}</${node.tag || (node.listType === "number" ? "ol" : "ul")}>`;
        case "listitem":
          return `<li>${inner()}</li>`;
        case "horizontalrule":
          return "<hr>";
        case "link":
        case "autolink": {
          const f = node.fields || {};
          let href = f.url || "#";
          if (f.linkType === "internal" && f.doc && f.doc.value && typeof f.doc.value === "object") href = f.doc.value.path || href;
          const target = f.newTab ? ' target="_blank" rel="noopener"' : "";
          return `<a href="${esc(href)}"${target}>${inner()}</a>`;
        }
        case "upload": {
          const src = mediaPath(node.value);
          if (!src) return "";
          if (String(node.value.mimeType || "").startsWith("video/")) return videoHtml(src, true);
          return `<p><img src="${esc(src)}" alt="${esc(node.value.alt || "")}" loading="lazy"></p>`;
        }
        default:
          return node.children ? inner() : "";
      }
    })
    .join("");
}

const richText = (value) => (value && value.root ? lexicalToHtml(value.root.children).trim() : "");

// ---------- shared ----------
const imageList = (list) =>
  (list || [])
    .map((row) => {
      const src = mediaPath(row.image);
      if (!src) return null;
      const out = { src, caption: row.caption || row.image.alt || "" };
      if (row.variant) out.variant = row.variant;
      return out;
    })
    .filter(Boolean);

const clean = (obj) => {
  for (const key of Object.keys(obj)) {
    const v = obj[key];
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(clean(v)).length)) delete obj[key];
  }
  return obj;
};

function seo(doc) {
  if (!doc.seo) return undefined;
  return clean({ title: doc.seo.title, description: doc.seo.description, no_index: doc.seo.noIndex || undefined });
}

function markdownFile(frontMatter, body) {
  const fm = yaml.dump(clean(frontMatter), { lineWidth: -1, noRefs: true });
  return `---\n${MARKER}\n${fm}---\n${body ? `${body}\n` : ""}`;
}

// ---------- products ----------
function productFile(p) {
  const slug = p.slug;
  const open = p.edition === "open";
  const frontMatter = {
    draft: false,
    title: p.title,
    description: p.description || undefined,
    price: p.price,
    basePrice: p.price,
    sku: p.sku,
    inStock: !p.soldOut,
    inventory: open ? -1 : Math.max(p.stock || 0, 0),
    edition: p.edition,
    featured: Boolean(p.featured),
    position: p.position,
    category: typeof p.category === "object" && p.category ? p.category.slug || p.category.title : p.category,
    fulfilment: p.fulfilment,
    supplier: p.supplier,
    shipping: p.shipping,
    ukOnly: p.shipping === "uk-only",
    deliveryNote: p.deliveryNote,
    variants: (p.variants || []).map((v) => ({
      name: v.name,
      type: v.type,
      required: v.required !== false,
      options: (v.options || []).map((o) =>
        clean({
          value: o.value,
          label: o.label,
          price: o.price ?? undefined,
          inStock: o.inStock !== false,
          checked: o.default || undefined,
          priceBySize: (o.priceBySize || []).length ? Object.fromEntries(o.priceBySize.map((r) => [r.size, r.price])) : undefined,
        }),
      ),
    })),
    images: imageList(p.images),
    additionalImages: imageList(p.additionalImages),
    dimensions: p.dimensions ? clean({ ...p.dimensions }) : undefined,
    seo: seo(p),
    date: p.publishedDate || p.createdAt,
    layout: "layouts/product.njk",
    permalink: p.path || `/shop/${slug}/`,
  };
  return { name: `${slug}.md`, content: markdownFile(frontMatter, richText(p.details)) };
}

// ---------- projects ----------
// A desktop video, a phone video, or both. With only one, it plays on every screen.
// With both, CSS shows .video-desktop above 768px and .video-mobile at 768px and below.
function videoHtml(src, autoplay, mobileSrc) {
  const flags = autoplay ? "controls autoplay loop muted playsinline" : "controls playsinline";
  const tag = (file, cls) => `<video${cls ? ` class="${cls}"` : ""} width="100%" height="auto" ${flags}>\n  <source src="${esc(file)}" type="video/mp4">\n</video>`;
  if (mobileSrc && mobileSrc !== src) return `${tag(src, "video-desktop")}\n${tag(mobileSrc, "video-mobile")}`;
  return tag(src);
}

const previewOf = (media) => (media && typeof media === "object" && media.previewGif && typeof media.previewGif === "object" ? media.previewGif : null);

// Tile shape follows the preview GIF, so a phone video gets a tall tile.
function gifShape(gif) {
  if (!gif.width || !gif.height) return undefined;
  const r = gif.height / gif.width;
  if (r > 1.1) return "portrait";
  if (r >= 0.9) return "square";
  return undefined; // landscape is the default tile
}

function projectFile(p) {
  const slug = p.slug;
  let thumbnail, thumbnailShape;
  const parts = [];
  for (const row of p.videos || []) {
    const desktop = mediaPath(row.video);
    const mobile = mediaPath(row.mobileVideo);
    if (!desktop && !mobile) continue;
    parts.push(desktop ? videoHtml(desktop, row.autoplay !== false, mobile) : videoHtml(mobile, row.autoplay !== false));
    // The tile preview comes from the desktop video, or from the phone video when that's all there is.
    const gif = previewOf(desktop ? row.video : row.mobileVideo) || previewOf(row.mobileVideo);
    if (!thumbnail && gif) {
      thumbnail = mediaPath(gif, GIFS);
      thumbnailShape = gifShape(gif);
    }
  }
  const text = richText(p.body);
  if (text) parts.push(text);
  if (p.showShopButton) {
    const product = p.shopProduct && typeof p.shopProduct === "object" ? p.shopProduct : null;
    parts.push(`<a href="${esc((product && product.path) || "/shop/")}" class="btn-shop-now">SHOP NOW</a>`);
  }
  const frontMatter = {
    draft: false,
    title: p.title,
    description: p.description || undefined,
    year: p.year,
    position: p.position,
    images: imageList(p.images),
    thumbnail,
    thumbnailShape,
    seo: seo(p),
    date: p.publishedDate || p.createdAt,
  };
  // No permalink: the project layout builds /project/<title slug>/ exactly as the
  // site always has (some live addresses keep dots, e.g. "seoul-s.korea").
  return { name: `${slug}.md`, content: markdownFile(frontMatter, parts.join("\n\n")) };
}

// ---------- writing ----------
function replaceFolder(folder, files) {
  const dir = path.join(ROOT, folder);
  fs.mkdirSync(dir, { recursive: true });
  const keep = new Set(files.map((f) => f.name));
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith(".md") && !keep.has(name)) {
      fs.rmSync(path.join(dir, name));
      removed++;
    }
  }
  let changed = 0;
  for (const f of files) {
    const file = path.join(dir, f.name);
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === f.content) continue;
    fs.writeFileSync(file, f.content);
    changed++;
  }
  return { written: changed, removed };
}

async function main() {
  if (process.env.SKIP_CMS_SYNC === "1") {
    console.log("[cms] SKIP_CMS_SYNC=1: building from the files already in the folder.");
    return;
  }
  console.log(`[cms] Reading products and projects from ${CMS_URL} ...`);
  let products, projects;
  try {
    [products, projects] = await Promise.all([getAll("products", 1), getAll("projects", 2)]);
  } catch (err) {
    const msg = `[cms] Could not reach the admin: ${err.message}`;
    if (process.env.CMS_SYNC_STRICT === "1") throw new Error(msg);
    console.warn(`${msg}\n[cms] Keeping the existing files and building from them.`);
    return;
  }
  if (!products.length && !projects.length) throw new Error("[cms] The admin returned no products and no projects; refusing to empty the site.");

  const productFiles = products.filter((p) => p._status !== "draft").map(productFile);
  const projectFiles = projects.filter((p) => p._status !== "draft").map(projectFile);
  const fetched = await downloadMedia(); // download first: never write pages that point at missing files

  const pr = replaceFolder("products", productFiles);
  const pj = replaceFolder("projects", projectFiles);
  console.log(
    `[cms] ${productFiles.length} products (${pr.written} updated, ${pr.removed} removed), ` +
      `${projectFiles.length} projects (${pj.written} updated, ${pj.removed} removed), ${fetched} files downloaded.`,
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = { main, lexicalToHtml, productFile, projectFile };
