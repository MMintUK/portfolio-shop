// Creates a Stripe Checkout session for the cart.
//
// Prices, names and availability come ONLY from netlify/shop-catalogue.json,
// which is generated from products/*.md at build time. Anything the browser
// sends about price or product name is ignored.

const catalogue = require("../shop-catalogue.json");

const MAX_QUANTITY_PER_LINE = 10;
const MAX_LINES = 50;

const jsonHeaders = { "Content-Type": "application/json" };

const respond = (statusCode, body) => ({
  statusCode,
  headers: jsonHeaders,
  body: JSON.stringify(body),
});

const getBaseUrl = (event) => {
  if (process.env.URL) return process.env.URL;
  if (process.env.DEPLOY_PRIME_URL) return process.env.DEPLOY_PRIME_URL;

  const requestHeaders = event && event.headers ? event.headers : {};
  const host = requestHeaders["x-forwarded-host"] || requestHeaders.host;
  const proto = requestHeaders["x-forwarded-proto"] || "http";
  if (host) return `${proto}://${host}`;

  // Default for `netlify dev` based on netlify.toml
  return "http://localhost:4002";
};

// Work out which catalogue product a cart line refers to.
// New carts send productId; older carts only have id = "<productId>-<variant values>".
function findProductId(item) {
  if (item.productId && catalogue[item.productId]) return item.productId;
  if (typeof item.id !== "string") return null;
  if (catalogue[item.id]) return item.id;

  let best = null;
  for (const id of Object.keys(catalogue)) {
    if (item.id.startsWith(`${id}-`) && (!best || id.length > best.length)) {
      best = id;
    }
  }
  return best;
}

// The variant value the browser chose for a group, from either
// { size: "50cm x 50cm" } or the older { size: { value: "50cm x 50cm", ... } }.
function chosenValue(selections, key) {
  if (!selections || typeof selections !== "object") return undefined;
  const raw = selections[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "object") return raw.value === undefined ? undefined : String(raw.value);
  return String(raw);
}

class CartError extends Error {}

// Same rule as calculateTotalPrice() in product-variants.js:
// each chosen option gives a price (its priceBySize for the chosen size, else its
// own price); the line price is the highest of these, or the base price if none.
function priceLine(product, selections) {
  const chosen = [];

  for (const group of product.variants) {
    const value = chosenValue(selections, group.key);
    if (value === undefined || value === "") {
      if (group.required) {
        throw new CartError(`Please choose a ${group.name.toLowerCase()} for ${product.title}.`);
      }
      continue;
    }
    const option = group.options.find((o) => o.value === value);
    if (!option) {
      throw new CartError(`"${value}" is not an available ${group.name.toLowerCase()} for ${product.title}.`);
    }
    if (!option.inStock) {
      throw new CartError(`${product.title} (${option.label}) is sold out.`);
    }
    chosen.push({ group, option });
  }

  const sizeChoice = chosen.find(({ option }) => {
    const v = option.value.toLowerCase();
    return v.includes("cm") || v.includes("inch") || v.includes("size");
  });
  const sizeValue = sizeChoice ? sizeChoice.option.value : null;

  const prices = [];
  for (const { group, option } of chosen) {
    // Dropdowns only ever use the option's own price (as on the product page)
    const usesPriceBySize = group.type === "size" || group.options.length <= 4;
    if (usesPriceBySize && option.priceBySize) {
      const bySize = sizeValue !== null ? Number(option.priceBySize[sizeValue]) : NaN;
      if (Number.isFinite(bySize)) prices.push(bySize);
    } else if (option.price) {
      prices.push(option.price);
    }
  }

  const base = product.basePrice || product.price;
  const price = prices.length > 0 ? Math.max(...prices) : base;

  if (!Number.isFinite(price) || price <= 0) {
    throw new CartError(`${product.title} has no valid price. Please contact us.`);
  }

  const label = chosen
    .filter(({ option }) => option.value !== "none")
    .map(({ group, option }) => `${group.name}: ${option.label}`)
    .join(", ");

  return { price, label, chosen };
}

function buildLines(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new CartError("Your cart is empty.");
  }
  if (items.length > MAX_LINES) {
    throw new CartError("Too many items in the cart.");
  }

  const lines = [];
  const quantityByProduct = {};

  for (const item of items) {
    const productId = findProductId(item || {});
    const product = productId ? catalogue[productId] : null;
    if (!product) {
      throw new CartError(
        "One of the items in your cart is no longer available. Please remove it and try again."
      );
    }
    if (!product.inStock || product.inventory === 0) {
      throw new CartError(`${product.title} is sold out.`);
    }

    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY_PER_LINE) {
      throw new CartError(`Please choose a quantity between 1 and ${MAX_QUANTITY_PER_LINE} for ${product.title}.`);
    }

    quantityByProduct[productId] = (quantityByProduct[productId] || 0) + quantity;
    if (product.inventory > 0 && quantityByProduct[productId] > product.inventory) {
      throw new CartError(
        `Only ${product.inventory} of ${product.title} ${product.inventory === 1 ? "is" : "are"} available.`
      );
    }

    const { price, label, chosen } = priceLine(product, item.variants || item.options);
    lines.push({ productId, product, quantity, price, label, chosen });
  }

  return lines;
}

const describeLine = (line) =>
  `${line.product.title}${line.label ? ` [${line.label}]` : ""} - £${line.price} x ${line.quantity}`;

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: { Allow: "POST, OPTIONS" }, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return respond(405, { error: "Method Not Allowed" });
  }

  if (!process.env.STRIPE_SECRET_KEY) {
    console.error("STRIPE_SECRET_KEY environment variable is not set");
    return respond(500, { error: "Checkout is temporarily unavailable. Please try again later." });
  }

  let lines;
  try {
    const body = JSON.parse(event.body || "{}");
    lines = buildLines(body.items);
  } catch (error) {
    if (error instanceof CartError) {
      return respond(400, { error: error.message });
    }
    console.error("Invalid checkout request:", error.message);
    return respond(400, { error: "Invalid checkout request." });
  }

  try {
    const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
    const baseUrl = getBaseUrl(event).replace(/\/$/, "");
    const orderDetails = lines.map(describeLine);

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: lines.map((line) => ({
        price_data: {
          currency: "gbp",
          product_data: {
            name: line.label ? `${line.product.title} (${line.label})` : line.product.title,
            description: line.label ? `Selected options: ${line.label}` : `Product: ${line.product.title}`,
            metadata: {
              product_id: line.productId,
              sku: line.product.sku || "",
              variants: JSON.stringify(
                Object.fromEntries(line.chosen.map(({ group, option }) => [group.key, option.value]))
              ),
            },
          },
          unit_amount: Math.round(line.price * 100), // pounds to pence
        },
        quantity: line.quantity,
      })),
      mode: "payment",
      success_url: `${baseUrl}/checkout-success/`,
      cancel_url: `${baseUrl}/checkout-cancelled/`,
      customer_creation: "always",
      locale: "en-GB",
      shipping_address_collection: {
        allowed_countries: ["GB", "US", "CA", "AU"],
      },
      billing_address_collection: "required",
      metadata: {
        order_from: "MMINT.UK",
        items_summary: lines.map((l) => `${l.product.title} (Qty: ${l.quantity})`).join("; ").slice(0, 500),
        total_items: String(lines.reduce((sum, l) => sum + l.quantity, 0)),
        order_details: orderDetails.join(" | ").slice(0, 500),
      },
      invoice_creation: {
        enabled: true,
        invoice_data: {
          description: "Purchase from MMINT.UK",
          metadata: {
            order_details: orderDetails.join("; ").slice(0, 500),
          },
          rendering_options: {
            amount_tax_display: "include_inclusive_tax",
          },
        },
      },
    });

    return respond(200, { sessionId: session.id, url: session.url });
  } catch (error) {
    console.error("Stripe error:", {
      message: error.message,
      type: error.type,
      code: error.code,
    });
    return respond(500, { error: "We couldn't start checkout. Please try again in a moment." });
  }
};

// Exposed for tests only
exports._buildLines = buildLines;
