// Tidies the demo store's content so it reads like a shop that has been trading
// for a while: café menu, collections, FAQs, footer links, a live promotion and
// cleaned-up product copy. Safe to re-run (everything is upserted by slug/name).
//
//   node --env-file=.env scripts/polish-demo-content.mjs
//
// Café and promotion prices are PLACEHOLDERS for the demo; confirm with the shop.
import { createId } from "@paralleldrive/cuid2";
import pg from "pg";

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, params) => (await db.query(sql, params)).rows;

// ── Café menu (dine-in) ──────────────────────────────────────────────────────
const MENU = [
  { slug: "hot-coffee", title: "Hot Coffee", fixed: false, items: [["Espresso", 45], ["Double Espresso", 60], ["Turkish Coffee", 40], ["Cappuccino", 65], ["Café Latte", 70], ["Flat White", 75], ["Spanish Latte", 80]] },
  { slug: "hot-drinks", title: "Hot Drinks", fixed: false, items: [["Hot Chocolate", 70], ["Marshmallow Hot Chocolate", 85], ["Sahlab with Nuts", 70], ["Tea", 25], ["Mint Tea", 30]] },
  { slug: "iced-drinks", title: "Iced Drinks", fixed: false, items: [["Iced Latte", 80], ["Iced Spanish Latte", 90], ["Iced Mocha", 90], ["Caramel Frappé", 95], ["Lotus Milkshake", 100]] },
  { slug: "plated-desserts", title: "Plated Desserts", fixed: false, items: [["Om Ali", 75], ["Kunafa with Cream", 85], ["Molten Chocolate Cake", 95], ["Cheesecake Slice", 85], ["Roz Bel Laban", 50]] },
  { slug: "smoothes", title: "Smoothies", fixed: true, items: [["Mango Smoothie", 85], ["Watermelon Smoothie", 85], ["Strawberry Smoothie", 85], ["Mixed Berry Smoothie", 85]] },
  { slug: "juices", title: "Fresh Juices", fixed: false, items: [["Mango Juice", 60], ["Orange Juice", 45], ["Strawberry Juice", 60], ["Peach Juice", 65], ["Lemon Mint", 45]] },
];
for (const [i, m] of MENU.entries()) {
  let [cat] = await q(`SELECT id FROM "MenuCategory" WHERE slug = $1`, [m.slug]);
  if (cat) {
    await q(`UPDATE "MenuCategory" SET title=$2, "isFixedPrice"=$3, "order"=$4, "updatedAt"=now() WHERE id=$1`, [cat.id, m.title, m.fixed, i]);
    await q(`DELETE FROM "MenuItem" WHERE "categoryId"=$1`, [cat.id]);
  } else {
    cat = { id: createId() };
    await q(`INSERT INTO "MenuCategory" (id, title, slug, "order", "isFixedPrice", "updatedAt") VALUES ($1,$2,$3,$4,$5, now())`, [cat.id, m.title, m.slug, i, m.fixed]);
  }
  for (const [j, [name, price]] of m.items.entries()) {
    await q(`INSERT INTO "MenuItem" (id, name, price, "order", "categoryId", "updatedAt") VALUES ($1,$2,$3,$4,$5, now())`, [createId(), name, price, j, cat.id]);
  }
}
console.log(`café menu: ${MENU.length} sections, ${MENU.reduce((a, m) => a + m.items.length, 0)} items`);

// ── Product copy ─────────────────────────────────────────────────────────────
const COPY = {
  "fakhar-el-s3da": ["Fakhr El-Saada Kunafa", "Our kunafa collection: cream, nutella, mango and pistachio kunafa in one box, baked fresh every morning."],
  "raspberry-cake": [null, "Light vanilla sponge layered with fresh cream and raspberry compote, finished with a glossy berry glaze."],
  "cheese-cake": [null, "Baked New York–style cheesecake on a buttery biscuit base, topped with your choice of strawberry or blueberry."],
};
for (const [slug, [name, description]] of Object.entries(COPY)) {
  await q(`UPDATE "Product" SET name = COALESCE($2, name), description = $3, "updatedAt" = now() WHERE slug = $1`, [slug, name, description]);
}
await q(`UPDATE "ProductVariant" SET name = initcap(lower(name)) WHERE name ~ '^[0-9]+ [A-Z]+$'`);
await q(`UPDATE "Category" SET subtitle = 'Ice cream scoops & winter cups', "isFeatured" = true, "sliderOrder" = 6 WHERE slug = 'ice-cream-hot-drinks'`);

// Hide the old test reviews ("wowwww", "Good"…); the demo reviews replace them.
await q(`UPDATE "Review" SET "isApproved" = false WHERE id NOT LIKE 'demo\\_%'`);

// ── Collections ──────────────────────────────────────────────────────────────
const productImage = async (slug) => (await q(`SELECT images[1] AS img FROM "Product" WHERE slug=$1`, [slug]))[0]?.img ?? null;
const COLLECTIONS = [
  { slug: "winter-warmers", name: "Winter Warmers", description: "Hot chocolate, fresh meshabek and trays made for cold evenings.", products: ["marshmallow-hot-chocolate", "meshabek", "oriental-assorted-tray", "fakhar-el-s3da"], cats: [], image: "marshmallow-hot-chocolate" },
  { slug: "gift-boxes", name: "Gift Boxes", description: "Boxed and ready to take to a visit, a birthday or the office.", products: ["baklava-collection", "eid-kahk-tin", "moulid-halawa-box", "luxe-gateau"], cats: [], image: "luxe-gateau" },
  { slug: "party-trays", name: "Party Trays", description: "Mixed trays and whole cakes for family gatherings.", products: ["oriental-assorted-tray", "luxe-gateau", "saffron-opera", "raspberry-cake", "cheese-cake"], cats: [], image: "oriental-assorted-tray" },
];
await q(`UPDATE "Collection" SET "isActive" = false, "showInFooter" = false WHERE slug = 'ramadan'`); // out of season
for (const [i, c] of COLLECTIONS.entries()) {
  const image = await productImage(c.image);
  let [row] = await q(`SELECT id FROM "Collection" WHERE slug=$1`, [c.slug]);
  if (row) {
    await q(`UPDATE "Collection" SET name=$2, description=$3, image=$4, "order"=$5, "isActive"=true, "showInFooter"=true, "updatedAt"=now() WHERE id=$1`, [row.id, c.name, c.description, image, i + 1]);
    await q(`DELETE FROM "CollectionProduct" WHERE "collectionId"=$1`, [row.id]);
  } else {
    row = { id: createId() };
    await q(`INSERT INTO "Collection" (id, name, slug, description, image, "order", "isActive", "showInFooter", "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,true,true, now())`, [row.id, c.name, c.slug, c.description, image, i + 1]);
  }
  for (const [j, slug] of c.products.entries()) {
    await q(`INSERT INTO "CollectionProduct" ("collectionId", "productId", "order") SELECT $1, id, $3 FROM "Product" WHERE slug=$2 ON CONFLICT DO NOTHING`, [row.id, slug, j]);
  }
}
console.log(`collections: ${COLLECTIONS.map((c) => c.slug).join(", ")} (ramadan paused)`);

// ── FAQs ─────────────────────────────────────────────────────────────────────
const FAQS = [
  ["Which areas do you deliver to?", "We deliver around Menouf, El Sadat City and Sirs El Layan from the nearest branch. Pick your area at checkout and the delivery fee is shown before you order."],
  ["How do I pay?", "Cash on delivery, or pay at the counter when you pick up. You don't need an account to order."],
  ["Do you offer custom cake designs?", "Yes. Call your nearest branch at least 48 hours ahead with the size, flavour and the name or message you want on the cake."],
  ["Can I order for pickup?", "Yes. Choose pickup at checkout and pick the branch; we'll have it boxed and ready when you arrive."],
  ["How long do the sweets stay fresh?", "Gateau and cream cakes are best within 2 days in the fridge. Oriental sweets, kahk and baklava keep up to a week in a closed box at room temperature."],
  ["What are your opening hours?", "Our pastry shops open 9 AM to 11 PM, and Beba Café opens 7 AM to midnight, every day."],
];
await q(`DELETE FROM "Faq"`);
for (const [i, [question, answer]] of FAQS.entries()) {
  await q(`INSERT INTO "Faq" (id, question, answer, "order", "isActive", "updatedAt") VALUES ($1,$2,$3,$4,true, now())`, [createId(), question, answer, i + 1]);
}

// ── Footer links ─────────────────────────────────────────────────────────────
const LINKS = [
  ["Category", "Oriental Sweets", "/category/oriental-sweets"],
  ["Category", "Western Sweets", "/category/western-sweets"],
  ["Category", "Bakery", "/category/bakery"],
  ["Category", "Ice Cream & Hot Drinks", "/category/ice-cream-hot-drinks"],
  ["Explore", "Café Menu", "/menu"],
  ["Explore", "New Arrivals", "/new-arrivals"],
  ["Explore", "Shop All", "/shop"],
];
await q(`DELETE FROM "FooterLink"`);
for (const [i, [group, label, url]] of LINKS.entries()) {
  await q(`INSERT INTO "FooterLink" (id, label, url, "order", "isActive", "group", "updatedAt") VALUES ($1,$2,$3,$4,true,$5, now())`, [createId(), label, url, i + 1, group]);
}

// ── A live promotion so the storefront shows a real offer ────────────────────
await q(`DELETE FROM "Promotion" WHERE name = 'Winter Week'`);
const promoId = createId();
await q(`INSERT INTO "Promotion" (id, name, type, value, "startDate", "endDate", "isActive", "updatedAt")
         VALUES ($1, 'Winter Week', 'PERCENTAGE', 15, now() - interval '3 days', now() + interval '7 days', true, now())`, [promoId]);
await q(`INSERT INTO "_CategoryToPromotion" ("A", "B") SELECT id, $1 FROM "Category" WHERE slug = 'western-sweets'`, [promoId]);
console.log("faqs, footer links and Winter Week promotion (15% off Western Sweets) set");

await db.end();
