// Turns a Meta Shops checkout link into a basket.
//
// Meta (Instagram / Facebook Shop) opens /checkout/?products=<id>:<qty>,<id>:<qty>&coupon=<code>
// where <id> is the "id" column of meta-catalogue.csv. The catalogue map comes from
// _data/metaCheckout.js (embedded in the checkout page), so ids, names and prices
// always match the feed Meta reads.
//
// Plain ES module with no dependencies: used by the edge function (Deno) and by tests (Node).

export const MAX_QTY = 10;

export function resolveMetaCart(catalogue, searchParams) {
  const raw = searchParams.get("products") || "";
  const coupon = (searchParams.get("coupon") || "").trim();
  const notices = [];
  const basket = [];

  for (let entry of raw.split(",")) {
    entry = entry.trim();
    if (!entry) continue;
    const cut = entry.lastIndexOf(":");
    const id = (cut > -1 ? entry.slice(0, cut) : entry).trim();
    let qty = cut > -1 ? parseInt(entry.slice(cut + 1), 10) : 1;
    if (!Number.isFinite(qty) || qty < 1) qty = 1;

    const item = catalogue[id] || catalogue[id.toUpperCase()];
    if (!item) {
      notices.push(`One item from the shop (${id}) is no longer available, so it was not added.`);
      continue;
    }
    if (!item.inStock) {
      notices.push(`${item.name} is sold out, so it was not added.`);
      continue;
    }
    if (qty > MAX_QTY) {
      notices.push(`You can buy up to ${MAX_QTY} of ${item.name} in one order.`);
      qty = MAX_QTY;
    }

    const existing = basket.find((b) => b.id === item.id);
    if (existing) {
      existing.quantity = Math.min(MAX_QTY, existing.quantity + qty);
    } else {
      const line = { productId: item.productId, id: item.id, name: item.name, price: item.price, quantity: qty };
      if (item.variants) line.variants = item.variants;
      basket.push(line);
    }
  }

  // The site has no discount codes, so a code is checked and refused out loud, never dropped silently.
  if (coupon) {
    notices.push(`The discount code "${coupon}" is not valid on this site, so no discount has been applied.`);
  }

  return { basket, notices, coupon, hadProducts: raw.trim() !== "" };
}

export function basketTotal(basket) {
  return basket.reduce((sum, line) => sum + line.price * line.quantity, 0);
}

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const money = (n) => `£${Number(n).toFixed(2)}`;

// Same markup cart.js draws on /cart/, so the page looks identical before and after JavaScript runs.
export function renderBasketLines(basket) {
  return basket
    .map(
      (item) => `
      <div class="cart-item">
        <div class="cart-item-info">
          <h3>${escapeHtml(item.name)}</h3>
          <p class="cart-item-price">${money(item.price)}</p>
        </div>
        <div class="cart-item-controls">
          <label for="qty-${escapeHtml(item.id)}">Quantity:</label>
          <input type="number" id="qty-${escapeHtml(item.id)}" class="quantity-input" data-product-id="${escapeHtml(item.id)}" value="${item.quantity}" min="1" max="${MAX_QTY}">
          <button class="remove-item-btn" data-product-id="${escapeHtml(item.id)}">Remove</button>
        </div>
        <div class="cart-item-total">${money(item.price * item.quantity)}</div>
      </div>`
    )
    .join("");
}

// Fills the static /checkout/ page (checkout.njk) with the basket. Returns the page unchanged
// if its markers are missing (the HTML minifier may write hidden as hidden=""), so a template change can never break the page outright.
export function fillCheckoutPage(html, result) {
  const { basket, notices } = result;
  const json = JSON.stringify({ basket, notices }).replace(/</g, "\\u003c");
  let out = html;

  out = out.replace(
    /<p id="shop-notice" class="shop-notice" hidden(?:="")?><\/p>/,
    notices.length ? `<p id="shop-notice" class="shop-notice">${escapeHtml(notices.join(" "))}</p>` : "$&"
  );

  if (basket.length) {
    out = out
      .replace(/<div id="cart-items"><\/div>/, `<div id="cart-items">${renderBasketLines(basket)}</div>`)
      .replace(/<div id="cart-summary" hidden(?:="")?>/, '<div id="cart-summary">')
      .replace(/<span id="cart-total-amount">0\.00<\/span>/, `<span id="cart-total-amount">${basketTotal(basket).toFixed(2)}</span>`);
  } else {
    out = out.replace(/<div id="cart-empty" hidden(?:="")?>/, '<div id="cart-empty">');
  }

  return out.replace(
    /<script type="application\/json" id="meta-basket">null<\/script>/,
    `<script type="application/json" id="meta-basket">${json}</script>`
  );
}
