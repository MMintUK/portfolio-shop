// Map of Meta catalogue item id -> what to put in the site cart.
// Used by /checkout/ (checkout.njk), the "checkout URL" Instagram and Facebook
// Shop send buyers to. Built from the same rules as the feed, so ids match.
const slugify = require("slugify");
const { feedProducts, pageUrlFor } = require("../scripts/build-meta-feed.js");
const { productItems } = require("../scripts/lib/meta-catalogue.js");

const slug = (str) => slugify(String(str), { lower: true, replacement: "-", strict: true });

module.exports = function () {
  const items = {};
  for (const { data: p } of feedProducts()) {
    const productId = slug(p.title); // same as data-product-id on the product page
    for (const item of productItems(p, pageUrlFor(p))) {
      const variants = {};
      for (const c of item.choices) {
        variants[c.key] = { value: c.value, price: c.price, priceBySize: c.priceBySize, inStock: c.inStock };
      }
      const display = item.choices
        .filter((c) => c.value !== "none")
        .map((c) => `${c.key}: ${c.value}`)
        .join(", ");
      items[item.id] = {
        productId,
        id: item.choices.length ? `${productId}-${item.choices.map((c) => c.value).join("-")}` : productId,
        name: p.title + (display ? ` (${display})` : ""),
        price: item.price,
        variants: item.choices.length ? variants : undefined,
        inStock: item.inStock,
        url: item.link,
      };
    }
  }
  return items;
};
