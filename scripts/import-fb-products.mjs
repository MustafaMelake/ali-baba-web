// One-off import of products photographed on the Ali Baba Facebook page
// (facebook.com/AliBabaPastry). Crops the promo overlays off each photo, uploads
// it to R2 under products/, and creates the product + variants.
//
//   node --env-file=.env scripts/import-fb-products.mjs <folder-with-photos>
//
// Prices: only "Luxe Gateau — Half Dozen" (125 EGP) comes from a Facebook post.
// Every other price is a PLACEHOLDER for the demo; confirm with the shop.
// Re-running skips products whose slug already exists.
import path from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createId } from "@paralleldrive/cuid2";
import pg from "pg";
import sharp from "sharp";

const dir = process.argv[2];
if (!dir) throw new Error("Pass the folder that holds p3.jpg … p8.jpg");

const s3 = new S3Client({
  region: "auto",
  endpoint: process.env.R2_ENDPOINT,
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY },
});
const base = process.env.NEXT_PUBLIC_R2_PUBLIC_BASE_URL.replace(/\/$/, "");

async function upload(file, crop) {
  let img = sharp(path.join(dir, file));
  if (crop) img = img.extract(crop);
  const body = await img.resize({ width: 1200, withoutEnlargement: true }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
  const key = `products/${createId()}.jpg`;
  await s3.send(new PutObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key, Body: body, ContentType: "image/jpeg" }));
  return `${base}/${key}`;
}

const NEW_CATEGORY = { name: "Ice Cream & Hot Drinks", slug: "ice-cream-hot-drinks", subtitle: "Scoops and winter cups" };

const PRODUCTS = [
  {
    name: "Luxe Gateau",
    slug: "luxe-gateau",
    category: "western-sweets",
    featured: true,
    description: "جاتوه لوكس — layered sponge slices: Lotus caramel, chocolate crunch, strawberry and mango, each topped with the Ali Baba seal.",
    photos: [["p8.jpg", { left: 0, top: 280, width: 1080, height: 680 }], ["p3.jpg", { left: 400, top: 260, width: 1100, height: 980 }]],
    variants: [["Half Dozen", 125], ["Dozen", 240]],
  },
  {
    name: "Oriental Assorted Tray",
    slug: "oriental-assorted-tray",
    category: "oriental-sweets",
    featured: true,
    description: "شرقي مشكل — a mixed tray of kunafa, basbousa, cashew cream bars and filled bites, finished with nuts and fruit.",
    photos: [["p4.jpg", { left: 380, top: 250, width: 1120, height: 990 }]],
    variants: [["500 g Tray", 190], ["1 kg Tray", 360]],
  },
  {
    name: "Meshabek",
    slug: "meshabek",
    category: "oriental-sweets",
    featured: false,
    description: "مشبك — crisp golden spirals soaked in light syrup, packed fresh every morning.",
    photos: [["p7.jpg", null]],
    variants: [["500 g Box", 70], ["1 kg Box", 130]],
  },
  {
    name: "Marshmallow Hot Chocolate",
    slug: "marshmallow-hot-chocolate",
    category: NEW_CATEGORY.slug,
    featured: false,
    description: "هوت شوكلت — rich hot chocolate under toasted marshmallows and a hazelnut praline.",
    photos: [["p5.jpg", { left: 330, top: 450, width: 550, height: 840 }]],
    variants: [["Cup", 75]],
  },
  {
    name: "Mango Ice Cream",
    slug: "mango-ice-cream",
    category: NEW_CATEGORY.slug,
    featured: false,
    description: "آيس كريم مانجو — Egyptian mango, churned in-house.",
    photos: [["p5.jpg", { left: 760, top: 820, width: 480, height: 450 }]],
    variants: [["Single Scoop", 40], ["Double Scoop", 70]],
  },
];

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (sql, params) => (await db.query(sql, params)).rows;

const cats = Object.fromEntries((await q(`SELECT slug, id FROM "Category"`)).map((c) => [c.slug, c.id]));

for (const p of PRODUCTS) {
  if ((await q(`SELECT 1 FROM "Product" WHERE slug = $1`, [p.slug])).length) {
    console.log(`skip ${p.slug} (exists)`);
    continue;
  }
  if (!cats[p.category] && p.category === NEW_CATEGORY.slug) {
    const id = createId();
    const image = await upload(...p.photos[0]);
    await q(`INSERT INTO "Category" (id, name, slug, subtitle, image, "updatedAt") VALUES ($1,$2,$3,$4,$5, now())`,
      [id, NEW_CATEGORY.name, NEW_CATEGORY.slug, NEW_CATEGORY.subtitle, image]);
    cats[p.category] = id;
    console.log(`category ${NEW_CATEGORY.slug}`);
  }
  const images = [];
  for (const [file, crop] of p.photos) images.push(await upload(file, crop));
  const productId = createId();
  await q(`INSERT INTO "Product" (id, name, slug, description, images, "isFeatured", "categoryId", "updatedAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7, now())`, [productId, p.name, p.slug, p.description, images, p.featured, cats[p.category]]);
  for (const [name, price] of p.variants) {
    await q(`INSERT INTO "ProductVariant" (id, "productId", name, price, "updatedAt") VALUES ($1,$2,$3,$4, now())`,
      [createId(), productId, name, price]);
  }
  console.log(`added ${p.slug} (${images.length} photo, ${p.variants.length} variants)`);
}
await db.end();
