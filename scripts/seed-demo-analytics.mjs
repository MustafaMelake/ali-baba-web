// Seeds believable demo activity (orders + storefront visits) so the admin
// dashboard and /admin/analytics look alive in a sales demo.
//
// By default it only runs against the Neon branch "demo-analytics"; pointing it
// at the production branch needs an explicit --allow-prod.
//
//   node --env-file=.env.demo scripts/seed-demo-analytics.mjs
//
// Every seeded row is tagged (Order.id / VisitEvent.id start with "demo_"), so
// `--reset` removes them again before re-seeding.
import crypto from "node:crypto";
import pg from "pg";

const PROD_ENDPOINT = "ep-crimson-bread-as6b05a7";
const url = process.env.DATABASE_URL ?? "";
if (!url) throw new Error("DATABASE_URL is missing");
// The owner confirmed (2026-12-13) that the production branch only holds demo
// data too, so --allow-prod lets the live site show the seeded activity.
if (url.includes(PROD_ENDPOINT) && !process.argv.includes("--allow-prod")) {
  throw new Error("Refusing to seed: this DATABASE_URL is the PRODUCTION branch. Use .env.demo.");
}

const DAYS = 75;
const db = new pg.Client({ connectionString: url });
await db.connect();
const q = async (sql, params) => (await db.query(sql, params)).rows;

// ── Deterministic randomness, so re-runs give the same charts ───────────────
let seed = 20261213;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const weighted = (pairs) => {
  const total = pairs.reduce((a, [, w]) => a + w, 0);
  let r = rand() * total;
  for (const [v, w] of pairs) if ((r -= w) <= 0) return v;
  return pairs[pairs.length - 1][0];
};
const id = () => "demo_" + crypto.randomBytes(10).toString("hex");
const poisson = (mean) => Math.max(0, Math.round(mean + (rand() + rand() + rand() - 1.5) * Math.sqrt(mean) * 1.4));

// ── Cairo wall time → UTC instant (DST-safe via Intl) ────────────────────────
function cairoOffsetMinutes(utc) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", timeZoneName: "shortOffset" })
    .formatToParts(utc)
    .find((p) => p.type === "timeZoneName").value; // "GMT+2"
  const m = parts.match(/GMT([+-]\d+)(?::(\d+))?/);
  return m ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] ?? 0) : 120;
}
function cairoToUtc(y, mo, d, h, mi) {
  const guess = new Date(Date.UTC(y, mo, d, h, mi));
  return new Date(guess.getTime() - cairoOffsetMinutes(guess) * 60000);
}
function cairoParts(date) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month - 1, d: +p.day, h: +p.hour % 24 };
}

// ── Reset previous demo rows ─────────────────────────────────────────────────
const del = await q(`DELETE FROM "Order" WHERE id LIKE 'demo\\_%' RETURNING 1`);
const delV = await q(`DELETE FROM "VisitEvent" WHERE id LIKE 'demo\\_%' RETURNING 1`);
await q(`DELETE FROM "User" WHERE id LIKE 'demo\\_%'`);
console.log(`cleared ${del.length} demo orders, ${delV.length} demo visit events`);
if (process.argv.includes("--reset")) {
  await db.end();
  process.exit(0);
}

// ── Catalog & branches as they really are ────────────────────────────────────
const branches = await q(`SELECT id, name, slug, "deliveryFee"::float AS fee FROM "Branch" WHERE "isActive"`);
const variants = await q(`
  SELECT v.id, v.name AS variant, v.price::float AS price, p.id AS "productId", p.slug, p.name AS product
  FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId" WHERE v."isAvailable"`);
const [settings] = await q(`SELECT "isVatEnabled", "vatRate" FROM "StoreSettings" WHERE id = 'store'`);
if (!branches.length || !variants.length) throw new Error("No active branches or variants to seed against");

const BRANCH_WEIGHT = { menouf: 38, "el-sadat": 26, "menouf-2nd": 21, sirs: 15 };
const CITY = { menouf: "MENOUF", "menouf-2nd": "MENOUF", "el-sadat": "SADAT", sirs: "SARS", barheem: "BARHEEM" };
const branchPairs = branches.map((b) => [b, BRANCH_WEIGHT[b.slug] ?? 12]);

// Cheap everyday items sell most; whole cakes and big boxes less often.
const variantPairs = variants.map((v) => [v, v.price <= 100 ? 9 : v.price <= 250 ? 6 : v.price <= 450 ? 3.5 : 2]);
// Each branch leans on different favourites, so the per-branch best-seller
// lists don't all read the same.
const branchVariantPairs = new Map(
  branches.map((b, bi) => [
    b.id,
    variantPairs.map(([v, w], vi) => [v, w * (0.45 + ((vi * 7 + bi * 5) % 11) / 6)]),
  ]),
);
const qtyFor = (v) => (v.price <= 40 ? 2 + Math.floor(rand() * 5) : v.price <= 120 ? 1 + Math.floor(rand() * 3) : rand() < 0.85 ? 1 : 2);

// Hour-of-day shape (Cairo): late-morning bump, afternoon, big evening peak.
const HOURS = [[9, 2], [10, 4], [11, 6], [12, 7], [13, 8], [14, 7], [15, 6], [16, 7], [17, 9], [18, 11], [19, 14], [20, 16], [21, 15], [22, 11], [23, 6], [0, 2]];
// Weekday multiplier (0 = Sunday). Thursday night and Friday are the Egyptian weekend peak.
const WEEKDAY = [1.0, 0.9, 0.9, 1.0, 1.35, 1.5, 1.15];

const FIRST = ["أحمد", "محمد", "محمود", "مصطفى", "عمر", "يوسف", "كريم", "إسلام", "هاني", "طارق", "سارة", "منى", "ندى", "مريم", "آية", "هبة", "رنا", "دينا", "ياسمين", "نورهان", "شيماء", "إيمان", "خالد", "عبدالله", "حسام"];
const LAST = ["السيد", "عبدالعزيز", "إبراهيم", "حسن", "الشاذلي", "منصور", "سليمان", "فتحي", "عاشور", "رمضان", "الجمال", "شعبان", "عطية", "زكي", "النجار"];
const STREETS = ["شارع الجيش", "شارع البحر", "ميدان المحطة", "شارع الجمهورية", "شارع المدارس", "الحي الثالث", "المنطقة السابعة", "شارع سعد زغلول", "عمارات الأوقاف"];
const NOTES = [null, null, null, null, null, "من غير سكر بودرة لو سمحت", "عيد ميلاد، اكتبوا Happy Birthday", "اتصل قبل ما توصل", "الدور التالت", "تغليف هدية"];

// A pool of returning customers (repeat buyers make the data feel real).
const customers = Array.from({ length: 420 }, () => ({
  name: `${pick(FIRST)} ${pick(LAST)}`,
  phone: `+201${pick(["0", "1", "2", "5"])}${String(Math.floor(rand() * 1e8)).padStart(8, "0")}`,
}));

// About 45% of buyers have an account (the rest order as guests). Accounts
// are created over the window so "new customers" has a real trend.
const accounts = customers.slice(0, 190).map((c, i) => ({
  ...c,
  id: id(),
  email: `customer${i + 1}@demo.alibaba.test`,
  createdAt: new Date(Date.now() - (DAYS - (i / 190) * DAYS) * 86400000 + rand() * 86400000),
}));
const accountByPhone = new Map(accounts.map((a) => [a.phone, a]));

// ── Orders ───────────────────────────────────────────────────────────────────
const now = new Date();
const today = cairoParts(now);
const orders = [];
const items = [];

for (let back = DAYS - 1; back >= 0; back--) {
  const dayUtc = new Date(Date.UTC(today.y, today.mo, today.d - back, 12));
  const y = dayUtc.getUTCFullYear(), mo = dayUtc.getUTCMonth(), d = dayUtc.getUTCDate();
  const growth = 9 + (DAYS - back) * 0.16; // steady growth over the window
  // Today's count is planned for the full day (only the hours so far are kept),
  // weighted up a little so the "vs yesterday" badge compares like for like.
  let count = poisson(growth * WEEKDAY[dayUtc.getUTCDay()] * (back === 0 ? 1.6 : 1));

  for (let i = 0; i < count; i++) {
    const hour = weighted(HOURS);
    const createdAt = cairoToUtc(y, mo, hour === 0 ? d + 1 : d, hour, Math.floor(rand() * 60));
    if (createdAt > now) continue; // today: only up to the current minute

    const ageMin = (now - createdAt) / 60000;
    let status;
    if (ageMin < 25) status = "PENDING";
    else if (ageMin < 55) status = weighted([["PREPARING", 6], ["PENDING", 1]]);
    else if (ageMin < 100) status = weighted([["SHIPPED", 5], ["PREPARING", 2], ["DELIVERED", 2]]);
    else status = weighted([["DELIVERED", 93], ["CANCELLED", 7]]);

    const branch = weighted(branchPairs);
    const delivery = rand() < 0.72;
    const who = pick(customers);
    const account = accountByPhone.get(who.phone);
    const userId = account && account.createdAt <= createdAt ? account.id : null;
    const orderId = id();

    const lineCount = weighted([[1, 5], [2, 4], [3, 2], [4, 0.6]]);
    const chosen = new Map();
    for (let l = 0; l < lineCount; l++) {
      const v = weighted(branchVariantPairs.get(branch.id));
      chosen.set(v.id, { v, qty: (chosen.get(v.id)?.qty ?? 0) + qtyFor(v) });
    }
    let subtotal = 0;
    for (const { v, qty } of chosen.values()) {
      subtotal += v.price * qty;
      items.push([id(), orderId, v.id, v.product, v.variant, v.price.toFixed(2), qty]);
    }
    subtotal = Math.round(subtotal * 100) / 100;
    const fee = delivery ? branch.fee : 0;
    const vat = settings?.isVatEnabled ? Math.round(subtotal * settings.vatRate * 100) / 100 : 0;
    const total = Math.round((subtotal + fee + vat) * 100) / 100;
    const changed = status === "PENDING" ? null : new Date(createdAt.getTime() + (20 + rand() * 70) * 60000);

    orders.push({
      createdAt,
      status,
      row: [
        orderId, userId, subtotal.toFixed(2), fee.toFixed(2), total.toFixed(2), settings?.isVatEnabled ? settings.vatRate : 0,
        status, delivery ? "DELIVERY" : "PICKUP", changed && changed < now ? changed : null,
        delivery ? CITY[branch.slug] ?? "MENOUF" : null,
        delivery ? `${pick(STREETS)}، عمارة ${1 + Math.floor(rand() * 40)}` : null,
        delivery ? null : branch.name,
        branch.id, who.name, who.phone, pick(NOTES), createdAt, changed && changed < now ? changed : createdAt,
      ],
    });
  }
}

// Insert in time order so orderNumber climbs with the date, like real life.
orders.sort((a, b) => a.createdAt - b.createdAt);
const cols = `(id, "userId", subtotal, "deliveryFee", "totalAmount", "vatRate", status, fulfillment, "statusChangedAt",
  "deliveryCity", "addressLine", "pickupBranch", "branchId", "customerName", "customerPhone", "orderNotes", "createdAt", "updatedAt")`;
const casts = ["text", "text", "numeric", "numeric", "numeric", "float8", `"OrderStatus"`, `"FulfillmentMethod"`, "timestamp", `"DeliveryLocation"`, "text", "text", "text", "text", "text", "text", "timestamp", "timestamp"];

async function insertRows(table, columns, castList, rows, chunk = 300) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params = [];
    const values = part.map((r) => "(" + r.map((v, j) => { params.push(v instanceof Date ? v.toISOString() : v); return `$${params.length}::${castList[j]}`; }).join(",") + ")");
    await db.query(`INSERT INTO "${table}" ${columns} VALUES ${values.join(",")}`, params);
  }
}

await insertRows("User", `(id, name, email, "emailVerified", role, "createdAt", "updatedAt")`,
  ["text", "text", "text", "bool", `"UserRole"`, "timestamp", "timestamp"],
  accounts.map((a) => [a.id, a.name, a.email, true, "USER", a.createdAt, a.createdAt]));
await insertRows("Order", cols, casts, orders.map((o) => o.row), 200);
await insertRows("OrderItem", `(id, "orderId", "variantId", "productName", "variantName", "unitPrice", quantity)`,
  ["text", "text", "text", "text", "text", "numeric", "int4"], items, 400);

// ── Storefront visits for the funnel (last 30 days) ──────────────────────────
const ordersPerDay = new Map();
for (const o of orders) {
  const p = cairoParts(o.createdAt);
  const k = `${p.y}-${p.mo}-${p.d}`;
  ordersPerDay.set(k, (ordersPerDay.get(k) ?? 0) + 1);
}
const products = [...new Map(variants.map((v) => [v.productId, v])).values()];
const visits = [];
for (let back = 29; back >= 0; back--) {
  const dayUtc = new Date(Date.UTC(today.y, today.mo, today.d - back, 12));
  const k = `${dayUtc.getUTCFullYear()}-${dayUtc.getUTCMonth()}-${dayUtc.getUTCDate()}`;
  const visitors = Math.round((ordersPerDay.get(k) ?? 10) * (16 + rand() * 6));
  for (let v = 0; v < visitors; v++) {
    const visitorId = crypto.randomUUID();
    const hour = weighted(HOURS);
    let t = cairoToUtc(dayUtc.getUTCFullYear(), dayUtc.getUTCMonth(), dayUtc.getUTCDate(), hour, Math.floor(rand() * 60));
    if (t > now) continue;
    const branch = weighted(branchPairs);
    const step = () => (t = new Date(t.getTime() + (20 + rand() * 90) * 1000));
    const views = 1 + Math.floor(rand() * 4);
    for (let i = 0; i < views; i++) visits.push([id(), "VIEW", visitorId, pick(["/", "/shop", "/menu", "/category/oriental", "/offers"]), null, null, step()]);
    if (rand() < 0.52) {
      const p = pick(products);
      visits.push([id(), "PRODUCT_VIEW", visitorId, `/product/${p.slug}`, branch.id, p.productId, step()]);
      if (rand() < 0.27) {
        visits.push([id(), "ADD_TO_CART", visitorId, `/product/${p.slug}`, branch.id, p.productId, step()]);
        if (rand() < 0.62) visits.push([id(), "CHECKOUT_START", visitorId, "/checkout", branch.id, null, step()]);
      }
    }
  }
}
await insertRows("VisitEvent", `(id, type, "visitorId", path, "branchId", "productId", "createdAt")`,
  ["text", `"VisitEventType"`, "text", "text", "text", "text", "timestamp"], visits, 1000);

// ── Reviews from the seeded customers ────────────────────────────────────────
// Sample reviews for the demo storefront (the site is marked as a demo and
// noindex). Written per product family so they read naturally.
const REVIEWS = {
  generic: [
    [5, "طازة جدًا والتغليف شيك، وصل في معاده"], [5, "Always fresh, the Menouf branch never disappoints."], [4, "حلو جدًا بس كنت أتمنى الكمية تبقى أكبر شوية"],
    [5, "أحسن حلواني في المنوفية بجد"], [5, "Ordered for a family visit and everyone asked where it was from."], [4, "Good quality, delivery took a bit longer on Friday night."],
    [5, "الطعم زي ما هو من سنين، تسلم ايديكم"], [3, "كويس بس السكر كان زيادة شوية بالنسبالي"], [5, "Second time ordering this week 😅"],
  ],
  oriental: [[5, "الكنافة مقرمشة والقشطة فريش، تحفة"], [5, "Best baklava around, not too sweet."], [5, "الصينية المشكلة كانت ملكة في العزومة"], [4, "المشبك سخن ومقرمش، بس محتاج يتاكل في نفس اليوم"]],
  western: [[5, "The lotus gateau is unreal, the kids finished the box in minutes."], [5, "الجاتوه طري والكريمة خفيفة مش تقيلة"], [5, "Cheesecake is creamy and the base is perfect."], [4, "التورتة جميلة والشكل زي الصورة بالظبط"]],
  drinks: [[5, "الهوت شوكليت بالمارشميلو أحسن حاجة في الشتا"], [5, "Mango ice cream tastes like real mango, not syrup."], [4, "حلو بس كنت عايزه أسخن شوية"]],
  bakery: [[5, "Croissants are flaky and buttery, as good as Cairo cafés."], [4, "الكرواسون طازة الصبح بس بيخلص بسرعة"]],
};
const FAMILY = { "oriental-sweets": "oriental", "western-sweets": "western", "ice-cream-hot-drinks": "drinks", bakery: "bakery" };
const productCats = await q(`SELECT p.id, c.slug AS cat FROM "Product" p JOIN "Category" c ON c.id = p."categoryId" WHERE p."isAvailable"`);
const reviews = [];
for (const p of productCats) {
  const pool = [...(REVIEWS[FAMILY[p.cat]] ?? []), ...REVIEWS.generic];
  const n = 5 + Math.floor(rand() * 8);
  const used = new Set();
  for (let i = 0; i < n; i++) {
    const a = accounts[Math.floor(rand() * accounts.length)];
    if (used.has(a.id)) continue;
    used.add(a.id);
    const [rating, comment] = pool[i % pool.length];
    const createdAt = new Date(Math.max(a.createdAt.getTime() + 86400000, now - rand() * 55 * 86400000));
    if (createdAt > now) continue;
    reviews.push([id(), rating, comment, a.name, true, a.id, p.id, createdAt]);
  }
}
await insertRows("Review", `(id, rating, comment, "authorName", "isApproved", "userId", "productId", "createdAt")`,
  ["text", "int4", "text", "text", "bool", "text", "text", "timestamp"], reviews);
console.log(`seeded ${reviews.length} reviews`);

const delivered = orders.filter((o) => o.status === "DELIVERED");
const revenue = delivered.reduce((a, o) => a + Number(o.row[4]), 0);
console.log(`seeded ${accounts.length} customer accounts, ${orders.length} orders (${items.length} lines, ${delivered.length} delivered, ${Math.round(revenue).toLocaleString()} EGP) and ${visits.length} visit events over ${DAYS} days`);
await db.end();
