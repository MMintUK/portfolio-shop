// Run with: node --test tests/meta-checkout.test.mjs
// Checks the Meta Shops checkout link handling (netlify/edge-functions/meta-checkout).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveMetaCart, fillCheckoutPage } from "../netlify/edge-functions/meta-checkout/basket.js";

const catalogue = {
  "VISHNU-PRINT-A1-59CM-X-84CM-NONE": { productId: "vishnu-print", id: "vishnu-print-a1-none", name: "VISHNU Print - A1 59cm x 84cm, Unframed", price: 100, inStock: true, variants: { size: { value: "A1" } } },
  "MONKEY-TERRORIST-PRINT-A2-59CM-X-42CM-NONE": { productId: "monkey-terrorist-print", id: "monkey-a2-none", name: "Monkey Terrorist Print - A2 59cm x 42cm, Unframed", price: 70, inStock: true },
  "NIGHT-PAINTING": { productId: "night", id: "night", name: "NIGHT - Original Stencil on Wood", price: 1000, inStock: false },
};
const q = (s) => new URLSearchParams(s);

test("two products, quantity above 1, encoded the way Meta sends them", () => {
  const r = resolveMetaCart(catalogue, q("products=VISHNU-PRINT-A1-59CM-X-84CM-NONE%3A1%2CMONKEY-TERRORIST-PRINT-A2-59CM-X-42CM-NONE%3A2"));
  assert.deepEqual(r.basket.map((l) => [l.name, l.quantity, l.price]), [
    ["VISHNU Print - A1 59cm x 84cm, Unframed", 1, 100],
    ["Monkey Terrorist Print - A2 59cm x 42cm, Unframed", 2, 70],
  ]);
  assert.equal(r.basket[0].variants.size.value, "A1");
  assert.deepEqual(r.notices, []);
});

test("coupon is refused out loud, unknown and sold-out items are named", () => {
  const r = resolveMetaCart(catalogue, q("products=NOPE:1,NIGHT-PAINTING:1,vishnu-print-a1-59cm-x-84cm-none:20&coupon=SUMMER10"));
  assert.equal(r.basket.length, 1);
  assert.equal(r.basket[0].quantity, 10);
  assert.match(r.notices.join(" "), /\(NOPE\) is no longer available/);
  assert.match(r.notices.join(" "), /NIGHT - Original Stencil on Wood is sold out/);
  assert.match(r.notices.join(" "), /up to 10/);
  assert.match(r.notices.join(" "), /"SUMMER10" is not valid/);
});

test("page is filled on the server and names are escaped", () => {
  const html = '<p id="shop-notice" class="shop-notice" hidden=""></p><div id="cart-items"></div><div id="cart-empty" hidden=""></div><div id="cart-summary" hidden=""><span id="cart-total-amount">0.00</span></div><script type="application/json" id="meta-basket">null</script>';
  const cat = { X: { productId: "x", id: "x", name: "A <b>&</b> B", price: 12.5, inStock: true } };
  const out = fillCheckoutPage(html, resolveMetaCart(cat, q("products=X:2&coupon=BAD")));
  assert.match(out, /<h3>A &lt;b&gt;&amp;&lt;\/b&gt; B<\/h3>/);
  assert.match(out, /<span id="cart-total-amount">25.00<\/span>/);
  assert.match(out, /<div id="cart-summary">/);
  assert.match(out, /<p id="shop-notice" class="shop-notice">The discount code &quot;BAD&quot;/);
  assert.doesNotMatch(out, /id="meta-basket">null/);
});
