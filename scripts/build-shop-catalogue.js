// Builds netlify/shop-catalogue.json from products/*.md.
//
// The checkout function uses this file as the only source of truth for
// prices and availability, so the browser can never set its own price.
// It runs automatically before every Eleventy build (see .eleventy.js),
// so the catalogue always matches the product pages that were built.

const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");
const slugify = require("slugify");

const ROOT = path.join(__dirname, "..");
const PRODUCTS_DIR = path.join(ROOT, "products");
const OUTPUT = path.join(ROOT, "netlify", "shop-catalogue.json");

// Must match the "slug" filter in .eleventy.js, which builds the cart's product id
const slug = (str) =>
  slugify(String(str), { lower: true, replacement: "-", strict: true });

function readFrontMatter(file) {
  const raw = fs.readFileSync(file, "utf8");
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  return yaml.load(match[1]) || {};
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function buildCatalogue() {
  const catalogue = {};

  const files = fs
    .readdirSync(PRODUCTS_DIR)
    .filter((f) => f.endsWith(".md"))
    .sort();

  for (const file of files) {
    const data = readFrontMatter(path.join(PRODUCTS_DIR, file));
    if (!data || !data.title) continue;

    // Draft products are not built and cannot be bought
    if (data.draft) continue;

    const id = slug(data.title);
    if (catalogue[id]) {
      throw new Error(
        `Two products share the id "${id}" (${catalogue[id].file} and ${file}). Rename one title.`
      );
    }

    const variants = (data.variants || []).map((variant) => ({
      key: slug(variant.name || "option"),
      name: variant.name || "Option",
      type: variant.type || "option",
      required: Boolean(variant.required),
      options: (variant.options || []).map((option) => ({
        value: String(option.value),
        label: option.label || String(option.value),
        price: toNumber(option.price),
        priceBySize: option.priceBySize || null,
        inStock: option.inStock !== false,
      })),
    }));

    catalogue[id] = {
      file,
      title: data.title,
      sku: data.sku || null,
      price: toNumber(data.price),
      basePrice: toNumber(data.basePrice),
      inStock: data.inStock !== false,
      // -1 (or missing) means unlimited
      inventory: toNumber(data.inventory) === null ? -1 : toNumber(data.inventory),
      category: data.category || null,
      variants,
    };
  }

  return catalogue;
}

function writeCatalogue() {
  const catalogue = buildCatalogue();
  const json = JSON.stringify(catalogue, null, 2) + "\n";
  const existing = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, "utf8") : null;
  if (existing !== json) {
    fs.writeFileSync(OUTPUT, json);
  }
  console.log(
    `[shop-catalogue] ${Object.keys(catalogue).length} buyable products written to netlify/shop-catalogue.json`
  );
  return catalogue;
}

module.exports = { buildCatalogue, writeCatalogue, slug };

if (require.main === module) {
  writeCatalogue();
}
