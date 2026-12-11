#!/usr/bin/env node
/**
 * Builds the product catalogue feed for Meta Commerce Manager (Instagram Shop
 * and Facebook Shop) from products/*.md:
 *
 *   _site/meta-catalogue.csv          the feed Meta fetches on a schedule
 *   _site/assets/meta-feed/*.jpg      JPEG copies of the product photos
 *                                     (Meta does not take WebP)
 *
 * Runs after every Eleventy build (see .eleventy.js), so the feed always
 * matches what the admin published. Run it on its own after a build with
 * `node scripts/build-meta-feed.js`.
 *
 * Settings (environment variables, all optional):
 *   META_FEED_SHIP_COUNTRIES=GB,US,CA,AU   where non-UK-only items deliver to
 *                                          (shipping is included in the price)
 *   META_FEED_SKIP=1                       don't build the feed
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const yaml = require("js-yaml");
const sharp = require("sharp");
const { productItems } = require("./lib/meta-catalogue");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "_site");
const IMG_DIR = "assets/meta-feed";
const SITE_URL = "https://mmint.uk";
const BRAND = "MMINT";
// Google product category "Home & Garden > Decor > Artwork > Posters, Prints, & Visual Artwork"
const GOOGLE_CATEGORY = "500044";
const SHIP_COUNTRIES = (process.env.META_FEED_SHIP_COUNTRIES || "GB,US,CA,AU")
  .split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);

const COLUMNS = [
  "id", "item_group_id", "title", "description", "availability", "condition",
  "price", "link", "image_link", "additional_image_link", "brand",
  "google_product_category", "product_type", "size", "material", "shipping",
  "status", "custom_label_0", "custom_label_1", "custom_label_2",
];

function readProducts() {
  const dir = path.join(ROOT, "products");
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      if (!match) return null;
      const data = yaml.load(match[1]) || {};
      return { file: f, data, body: match[2] || "" };
    })
    .filter(Boolean);
}

function plainText(str) {
  return String(str || "")
    .replace(/<\/(p|li|h\d)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\*\*?|__|`|^#+\s*/gm, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function describe(product, body) {
  const parts = [plainText(product.description), plainText(body)].filter(Boolean);
  const d = product.dimensions || {};
  const details = ["print", "paper", "frame", "material", "finish", "width", "height", "depth"]
    .filter((k) => d[k]).map((k) => `${k[0].toUpperCase()}${k.slice(1)}: ${d[k]}`);
  if (details.length) parts.push(details.join(". "));
  parts.push("Price includes VAT and delivery.");
  return parts.join("\n").slice(0, 9999);
}

function csvCell(value) {
  const s = value === undefined || value === null ? "" : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// One JPEG per source photo, at most 2000px on the long side, white background.
const converted = new Map();
async function jpegFor(src) {
  if (!src) return null;
  if (converted.has(src)) return converted.get(src);
  const file = path.join(ROOT, src.replace(/^\//, ""));
  if (!fs.existsSync(file)) {
    console.warn(`[meta-feed] image missing, skipped: ${src}`);
    converted.set(src, null);
    return null;
  }
  const hash = crypto.createHash("sha1").update(src).digest("hex").slice(0, 8);
  const name = `${path.basename(src, path.extname(src)).replace(/[^a-zA-Z0-9_-]+/g, "-")}-${hash}.jpg`;
  const outFile = path.join(OUT, IMG_DIR, name);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await sharp(file)
    .rotate()
    .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85, mozjpeg: true })
    .toFile(outFile);
  const meta = await sharp(outFile).metadata();
  if (Math.min(meta.width, meta.height) < 500) {
    console.warn(`[meta-feed] ${src} is ${meta.width}x${meta.height}; Meta wants at least 500x500`);
  }
  const url = `${SITE_URL}/${IMG_DIR}/${name}`;
  converted.set(src, url);
  return url;
}

// Products that go in the feed (and can be bought through a Meta checkout link)
function feedProducts() {
  return readProducts().filter(({ data: p }) => {
    if (p.draft || p.permalink === false || !p.permalink || !p.title) return false;
    // A sold original will never come back: leave it out of the shop entirely.
    if (p.edition === "original" && (p.inStock === false || p.inventory === 0)) return false;
    return true;
  });
}

function pageUrlFor(p) {
  return `${SITE_URL}${p.permalink.startsWith("/") ? "" : "/"}${p.permalink}`;
}

async function buildFeed() {
  if (process.env.META_FEED_SKIP === "1") return;
  const rows = [];
  let products = 0;

  for (const { data: p, body } of feedProducts()) {
    const pageUrl = pageUrlFor(p);
    const description = describe(p, body);
    const ukOnly = p.ukOnly === true || p.shipping === "uk-only";
    const shipping = (ukOnly ? ["GB"] : SHIP_COUNTRIES)
      .map((c) => `${c}::Standard (included):0.00 GBP`).join(",");
    const allImages = (p.images || []).map((i) => i && i.src).filter(Boolean);

    products += 1;
    for (const item of productItems(p, pageUrl)) {
      const main = await jpegFor(item.image && item.image.src);
      if (!main) {
        console.warn(`[meta-feed] ${p.title}: no usable image, item left out`);
        continue;
      }
      const extras = [];
      for (const src of allImages) {
        if (item.image && src === item.image.src) continue;
        const url = await jpegFor(src);
        if (url) extras.push(url);
      }
      rows.push({
        id: item.id,
        item_group_id: item.groupId || "",
        title: item.title.slice(0, 200),
        description,
        availability: item.inStock ? "in stock" : "out of stock",
        condition: "new",
        price: `${item.price.toFixed(2)} GBP`,
        link: item.link,
        image_link: main,
        additional_image_link: extras.slice(0, 20).join(","),
        brand: BRAND,
        google_product_category: GOOGLE_CATEGORY,
        product_type: p.category === "paintings" ? "Art > Original paintings" : "Art > Prints",
        size: item.size || "",
        material: (p.dimensions && (p.dimensions.paper || p.dimensions.material)) || "",
        shipping,
        status: "active",
        custom_label_0: p.fulfilment || "",
        custom_label_1: p.edition || "",
        custom_label_2: ukOnly ? "uk-only" : "uk-and-international",
      });
    }
  }

  const csv = [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "meta-catalogue.csv"), csv);
  console.log(`[meta-feed] wrote meta-catalogue.csv: ${rows.length} items from ${products} products, ${[...converted.values()].filter(Boolean).length} JPEGs`);
}

module.exports = { buildFeed, feedProducts, pageUrlFor };

if (require.main === module) {
  buildFeed().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
