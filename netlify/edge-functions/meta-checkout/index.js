// Netlify Edge Function for https://mmint.uk/checkout/ (the checkout URL registered in
// Meta Commerce Manager). When Meta sends ?products=...&coupon=..., it writes the basket
// into the page on the server, so Meta's checker and buyers see the right items, names,
// quantities, prices and coupon message straight away, with or without JavaScript and with
// no redirect. Without those parameters the normal /checkout/ page is served untouched.
import { resolveMetaCart, fillCheckoutPage } from "./basket.js";

const CATALOGUE_RE = /<script type="application\/json" id="meta-checkout-items">([\s\S]*?)<\/script>/;

export default async (request, context) => {
  const url = new URL(request.url);
  const page = await context.next();

  const headers = new Headers(page.headers);
  // Never cache this page anywhere: every buyer's basket is different.
  headers.set("Cache-Control", "no-store, private");
  headers.set("Netlify-CDN-Cache-Control", "no-store");

  const isMetaLink = url.searchParams.has("products") || url.searchParams.has("coupon");
  const isHtml = (page.headers.get("content-type") || "").includes("text/html");
  if (!isMetaLink || !page.ok || !isHtml) {
    return new Response(page.body, { status: page.status, headers });
  }

  const html = await page.text();
  let catalogue = {};
  try {
    catalogue = JSON.parse((html.match(CATALOGUE_RE) || [])[1] || "{}");
  } catch (_) {
    // Fall through: the page's own script will still try in the browser.
    return new Response(html, { status: page.status, headers });
  }

  const result = resolveMetaCart(catalogue, url.searchParams);
  headers.delete("content-length");
  headers.delete("etag");
  return new Response(fillCheckoutPage(html, result), { status: 200, headers });
};

export const config = {
  path: ["/checkout", "/checkout/"],
};
