/**
 * Shared rules for turning a product (front matter of products/*.md) into the
 * items Meta (Facebook / Instagram Shop) expects: one item per combination of
 * options, each with its own price, availability, image and link.
 *
 * Used by scripts/build-meta-feed.js (the catalogue feed) and by the
 * `productOffers` filter in .eleventy.js (the structured data on product pages),
 * so the feed and the product pages always agree on prices.
 *
 * Prices follow the product page (product-variants.js): each chosen option gives
 * a price (its price for the chosen size if it has one, else its own price); the
 * item price is the highest of these, or the product's base price if none has one.
 */
const slugify = require("slugify");

const slug = (str) => slugify(String(str || ""), { lower: true, replacement: "-", strict: true });

function isSizeValue(value) {
  const v = String(value || "").toLowerCase();
  return v.includes("cm") || v.includes("inch") || v.includes("size");
}

// Every combination of options, e.g. [[size A, framed], [size A, unframed], ...]
function combinations(variants) {
  let combos = [[]];
  for (const group of variants) {
    const options = (group.options || []).filter((o) => o && o.value !== undefined);
    if (options.length === 0) continue;
    const next = [];
    for (const combo of combos) {
      for (const option of options) next.push([...combo, { group, option }]);
    }
    combos = next;
  }
  return combos;
}

function comboPrice(product, combo) {
  const size = combo.find(({ option }) => isSizeValue(option.value));
  const sizeValue = size ? size.option.value : null;
  const prices = [];
  for (const { option } of combo) {
    const bySize = option.priceBySize;
    if (bySize && sizeValue && bySize[sizeValue] !== undefined) {
      prices.push(Number(bySize[sizeValue]));
    } else if (option.price && !Number.isNaN(Number(option.price))) {
      prices.push(Number(option.price));
    }
  }
  const valid = prices.filter((p) => Number.isFinite(p) && p > 0);
  return valid.length ? Math.max(...valid) : Number(product.basePrice || product.price);
}

function productInStock(product) {
  return product.inStock !== false && product.inventory !== 0;
}

// Best image for a combination: an image whose `variant` tag (e.g. "framed-75cm")
// is fully contained in the chosen option values; otherwise the first image.
function imageFor(product, combo) {
  const images = (product.images || []).filter((i) => i && i.src);
  if (images.length === 0) return null;
  if (combo.length === 0) return images[0];
  const haystack = combo.map(({ option }) => slug(option.value)).join("-").split("-");
  let best = null;
  let bestScore = 0;
  for (const image of images) {
    if (!image.variant) continue;
    const tokens = slug(image.variant).split("-").filter(Boolean);
    if (tokens.length && tokens.every((t) => haystack.includes(t)) && tokens.length > bestScore) {
      best = image;
      bestScore = tokens.length;
    }
  }
  return best || images[0];
}

/**
 * The items for one product.
 * @param {object} product  front matter of a product file
 * @param {string} pageUrl  absolute URL of the product page
 */
function productItems(product, pageUrl) {
  const groupId = product.sku || slug(product.title);
  const baseInStock = productInStock(product);
  const combos = combinations(product.variants || []);

  return combos.map((combo) => {
    const params = new URLSearchParams();
    for (const { group, option } of combo) params.set(slug(group.name || "option"), option.value);
    const query = params.toString();
    const suffix = combo.map(({ option }) => slug(option.value)).join("-");
    const label = combo.map(({ option }) => option.label || option.value).join(", ");
    const sizeChoice = combo.find(({ group, option }) => group.type === "size" || isSizeValue(option.value));

    return {
      id: suffix ? `${groupId}-${suffix}`.toUpperCase().slice(0, 100) : String(groupId).toUpperCase().slice(0, 100),
      groupId: combo.length ? String(groupId).toUpperCase() : null,
      title: label ? `${product.title} - ${label}` : product.title,
      price: comboPrice(product, combo),
      inStock: baseInStock && combo.every(({ option }) => option.inStock !== false),
      link: query ? `${pageUrl}?${query}` : pageUrl,
      image: imageFor(product, combo),
      size: sizeChoice ? sizeChoice.option.label || sizeChoice.option.value : null,
      // The chosen options in the shape the site cart stores (see product-variants.js)
      choices: combo.map(({ group, option }) => ({
        key: slug(group.name || "option"),
        value: String(option.value),
        price: option.priceBySize ? 0 : Number(option.price) || 0,
        priceBySize: option.priceBySize || null,
        inStock: option.inStock !== false,
      })),
    };
  });
}

module.exports = { productItems, productInStock, slug };
