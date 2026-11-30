/**
 * Production Catalog Import — ElectroHub
 *
 * Imports the approved development catalog dataset (categories, brands, products,
 * images, specifications, inventory) into the production Supabase project.
 *
 * This script is the ONLY approved path to populate the production catalog.
 * It is NOT a general-purpose seed tool and explicitly refuses to run against any
 * database other than the approved production project.
 *
 * Safety:
 *   - Requires PROD_CATALOG_IMPORT_APPROVED=yepfgjehdstlxbpespun in the environment.
 *   - Requires DATABASE_URL and DIRECT_URL targeting the production Supabase project.
 *   - Dry-run by default; writes only when --apply is passed.
 *   - Upserts only catalog records (categories, brands, products, images, specs, inventory).
 *   - Never touches users, orders, payments, auth tokens, or any non-catalog table.
 *   - Idempotent: safe to rerun without duplicating or damaging existing data.
 *   - Existing inventory quantities are preserved on re-run.
 *   - Never runs if NODE_ENV=production (requires explicit override).
 *   - Uses bulk queries to minimize network round-trips on free-tier connections.
 *
 * Usage:
 *   # Dry-run (reviews what would be imported — no writes):
 *   NODE_ENV=development tsx scripts/prod-catalog-import.ts
 *
 *   # Apply (performs the actual import):
 *   NODE_ENV=development tsx scripts/prod-catalog-import.ts --apply
 *
 * Required environment variables (from .env.production.local or explicit export):
 *   DATABASE_URL                      — production transaction pooler URL
 *   DIRECT_URL                        — production session pooler URL
 *   DB_SSL_CA_CERT_PATH               — path to supabase-ca.pem (optional, falls back to bundled)
 *   PROD_CATALOG_IMPORT_APPROVED      — must equal "yepfgjehdstlxbpespun" to approve the run
 */

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import dotenv from 'dotenv';
import { productDataset, validateProductDataset } from '../prisma/product-seed.js';
import { describeDatabaseTarget, PROD_PROJECT } from '../src/lib/database-target.js';

// ─── Environment ─────────────────────────────────────────────────────────────

const root = path.resolve(__dirname, '..');

// Load database credentials from .env.production.local.
// NODE_ENV is intentionally NOT imported from that file; the caller must set NODE_ENV=development
// explicitly (the production env file sets NODE_ENV=production which would trip the safety gate).
// FORCE-OVERWRITE ambient env vars so development DATABASE_URL/DIRECT_URL don't bleed in from shell.
const PRESERVE_NODE_ENV = process.env.NODE_ENV;
const PRESERVE_APPROVAL = process.env.PROD_CATALOG_IMPORT_APPROVED;
// Load base defaults first (.env), then override with production-specific values (.env.production.local).
// The prod file is loaded last so its DATABASE_URL/DIRECT_URL always wins.
for (const file of ['.env', '.env.production.local']) {
  const p = path.join(root, file);
  if (existsSync(p)) {
    const parsed = dotenv.parse(readFileSync(p, 'utf8'));
    for (const [k, v] of Object.entries(parsed)) {
      if (k !== 'NODE_ENV' && k !== 'PROD_CATALOG_IMPORT_APPROVED') process.env[k] = v;
    }
  }
}
// Restore caller-controlled vars.
if (PRESERVE_NODE_ENV) process.env.NODE_ENV = PRESERVE_NODE_ENV;
if (PRESERVE_APPROVAL) process.env.PROD_CATALOG_IMPORT_APPROVED = PRESERVE_APPROVAL;

const apply = process.argv.includes('--apply');

// ─── Safety Gates ─────────────────────────────────────────────────────────────

if (process.env.NODE_ENV === 'production') {
  console.error('❌ This script must not run with NODE_ENV=production.');
  console.error('   Set NODE_ENV=development and load credentials from .env.production.local.');
  process.exit(1);
}

const APPROVED_PROJECT = 'yepfgjehdstlxbpespun';
const approvalToken = process.env.PROD_CATALOG_IMPORT_APPROVED?.trim();
if (approvalToken !== APPROVED_PROJECT) {
  console.error('❌ Production catalog import requires explicit approval.');
  console.error(`   Set PROD_CATALOG_IMPORT_APPROVED=${APPROVED_PROJECT} to approve.`);
  process.exit(1);
}

// Verify both URLs target the production project
for (const key of ['DATABASE_URL', 'DIRECT_URL'] as const) {
  const value = process.env[key];
  if (!value) {
    console.error(`❌ ${key} is not set. Load .env.production.local before running.`);
    process.exit(1);
  }
  let target;
  try { target = describeDatabaseTarget(value, { allowLoopbackCliTlsDisable: false }); }
  catch (err) {
    console.error(`❌ ${key} is invalid or disallowed: ${(err as Error).message}`);
    process.exit(1);
  }
  if (target.category !== 'production' || target.identity !== `supabase:${APPROVED_PROJECT}/postgres`) {
    console.error(`❌ ${key} must target the approved production project (got category="${target.category}", identity="${target.identity}").`);
    process.exit(1);
  }
}

// Use session pooler (DIRECT_URL) to avoid pgBouncer transaction-mode limitations
const runtimeUrl = new URL(process.env.DIRECT_URL!);
for (const p of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'pgbouncer']) runtimeUrl.searchParams.delete(p);

// TLS: load bundled CA or env-specified path
const defaultCaPath = path.resolve(root, 'prisma/supabase-ca.pem');
const caPath = process.env.DB_SSL_CA_CERT_PATH || (existsSync(defaultCaPath) ? defaultCaPath : undefined);
const ca = caPath ? readFileSync(caPath, 'utf8') : undefined;

// ─── Catalog Data ─────────────────────────────────────────────────────────────

const data = validateProductDataset(productDataset);

console.log('\n🔍 Catalog dataset summary:');
console.log(`   Categories:  ${data.categories.length}`);
console.log(`   Brands:      ${data.brands.length}`);
console.log(`   Products:    ${data.products.length}`);
console.log(`   Images:      ${data.products.reduce((n, p) => n + p.images.length, 0)}`);
console.log(`   Specs:       ${data.products.reduce((n, p) => n + p.specifications.length, 0)}`);

// ─── Database Connection ──────────────────────────────────────────────────────

const adapter = new PrismaPg({
  connectionString: runtimeUrl.toString(),
  max: 2,
  connectionTimeoutMillis: 30_000,
  ssl: ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: true },
});

const prisma = new PrismaClient({ adapter });

// ─── Import Logic ─────────────────────────────────────────────────────────────

async function runImport() {
  // Authenticate and verify identity
  const [{ current_database }] = await prisma.$queryRaw<[{ current_database: string }]>`
    SELECT current_database()::text AS current_database
  `;
  if (current_database !== 'postgres') throw new Error(`Unexpected DB name: "${current_database}"`);
  console.log(`\n✅ Connected to: ${runtimeUrl.hostname} → database "${current_database}"`);

  // ── Bulk pre-flight: load all existing catalog state in parallel ──────────
  console.log('\n📊 Loading existing production state...');
  const [existingCategories, existingBrands, existingProducts, existingUsers, existingOrders] = await Promise.all([
    prisma.category.findMany({ select: { id: true, slug: true, name: true, isActive: true, imageUrl: true } }),
    prisma.brand.findMany({ select: { id: true, slug: true, name: true } }),
    prisma.product.findMany({
      where: { OR: [
        { slug: { in: data.products.map(p => p.slug) } },
        { sku: { in: data.products.map(p => p.sku) } },
      ]},
      select: { id: true, slug: true, sku: true, categoryId: true, brandId: true, isTestFixture: true },
    }),
    prisma.user.count(),
    prisma.order.count(),
  ]);

  console.log(`   Categories: ${existingCategories.length} existing`);
  console.log(`   Brands:     ${existingBrands.length} existing`);
  console.log(`   Products:   ${existingProducts.length} existing`);
  console.log(`   Users:      ${existingUsers} (never modified by this script)`);
  console.log(`   Orders:     ${existingOrders} (never modified by this script)`);

  // Maps for quick lookup
  const catBySlug = new Map(existingCategories.map(c => [c.slug, c]));
  const brandBySlug = new Map(existingBrands.map(b => [b.slug, b]));
  const productBySlug = new Map(existingProducts.map(p => [p.slug, p]));
  const productBySku  = new Map(existingProducts.map(p => [p.sku, p]));

  // ── Identity conflict check ───────────────────────────────────────────────
  for (const product of data.products) {
    const bySlug = productBySlug.get(product.slug);
    const bySku  = productBySku.get(product.sku);
    if (bySlug && bySku && bySlug.id !== bySku.id) {
      throw new Error(`Product identity conflict: "${product.slug}" and "${product.sku}" map to different rows.`);
    }
  }

  // ── Build the import plan ─────────────────────────────────────────────────
  const categoriesToCreate = data.categories.filter(c => !catBySlug.has(c.slug));
  const categoriesToActivate = data.categories.filter(c => {
    const e = catBySlug.get(c.slug);
    return e && (!e.isActive || e.imageUrl !== c.imageUrl);
  });
  const brandsToCreate = data.brands.filter(b => !brandBySlug.has(b.slug));
  const productsToCreate: typeof data.products = [];
  const productsToUpdate: Array<{ id: string; product: typeof data.products[number] }> = [];
  for (const product of data.products) {
    const existing = productBySlug.get(product.slug) ?? productBySku.get(product.sku);
    if (!existing) {
      productsToCreate.push(product);
    } else {
      productsToUpdate.push({ id: existing.id, product });
    }
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  const mode = apply ? '🟡 APPLY' : '🔵 DRY-RUN';
  console.log(`\n📋 Import plan [${mode}]:`);
  console.log(`   Categories to create:   ${categoriesToCreate.length}`);
  console.log(`   Categories to activate: ${categoriesToActivate.length}`);
  console.log(`   Brands to create:       ${brandsToCreate.length}`);
  console.log(`   Products to create:     ${productsToCreate.length}  (${productsToCreate.map(p => p.sku).slice(0, 5).join(', ')}${productsToCreate.length > 5 ? '…' : ''})`);
  console.log(`   Products to upsert:     ${productsToUpdate.length}`);
  console.log(`   Images per product:     2 (delete-and-recreate)`);
  console.log(`   Specs per product:      ~7 avg (delete-and-recreate)`);

  if (!apply) {
    console.log('\n🔵 Dry-run complete. No data written.');
    console.log('   Review the plan above, then rerun with --apply to execute.');
    return;
  }

  // ── Execute ───────────────────────────────────────────────────────────────
  console.log('\n🚀 Executing import...');

  // 1. Categories
  if (categoriesToCreate.length) {
    await prisma.category.createMany({
      data: categoriesToCreate.map(c => ({ name: c.name, slug: c.slug, description: c.description, imageUrl: c.imageUrl, isActive: true })),
      skipDuplicates: true,
    });
    console.log(`   ✓ Created ${categoriesToCreate.length} categories`);
  }
  for (const c of categoriesToActivate) {
    await prisma.category.update({ where: { slug: c.slug }, data: { isActive: true, imageUrl: c.imageUrl } });
  }
  if (categoriesToActivate.length) console.log(`   ✓ Activated/updated ${categoriesToActivate.length} categories`);

  // 2. Brands
  if (brandsToCreate.length) {
    await prisma.brand.createMany({
      data: brandsToCreate.map(b => ({ name: b.name, slug: b.slug, description: b.description, logoUrl: b.logoUrl })),
      skipDuplicates: true,
    });
    console.log(`   ✓ Created ${brandsToCreate.length} brands`);
  }

  // 3. Reload IDs after creates
  const [freshCategories, freshBrands] = await Promise.all([
    prisma.category.findMany({ where: { slug: { in: data.categories.map(c => c.slug) } }, select: { id: true, slug: true } }),
    prisma.brand.findMany({ where: { slug: { in: data.brands.map(b => b.slug) } }, select: { id: true, slug: true } }),
  ]);
  const catIdBySlug  = new Map(freshCategories.map(c => [c.slug, c.id]));
  const brandIdBySlug = new Map(freshBrands.map(b => [b.slug, b.id]));

  // 4. Create new products (batch)
  if (productsToCreate.length) {
    // createMany doesn't support nested creates; create individually in batches of 10
    let created = 0;
    for (const product of productsToCreate) {
      const categoryId = catIdBySlug.get(product.categorySlug)!;
      const brandId = brandIdBySlug.get(product.brandSlug) ?? null;
      const p = await prisma.product.create({
        data: {
          name: product.name, slug: product.slug, sku: product.sku,
          description: product.description, modelNumber: product.modelNumber,
          categoryId, brandId,
          price: new Prisma.Decimal(product.price),
          compareAtPrice: product.compareAtPrice != null ? new Prisma.Decimal(product.compareAtPrice) : null,
          status: product.status as 'ACTIVE' | 'INACTIVE',
          storefrontVisible: true, isTestFixture: false,
          images: {
            createMany: {
              data: product.images.map(img => ({
                url: img.url, altText: img.altText, sortOrder: img.sortOrder,
                isPrimary: img.isPrimary, mediaState: 'PUBLISHED', storageProvider: 'LEGACY_LOCAL',
              })),
            },
          },
          specifications: {
            createMany: { data: product.specifications.map(s => ({ group: s.group, name: s.name, value: s.value, sortOrder: s.sortOrder })) },
          },
          inventory: {
            create: {
              quantity: product.quantity, lowStockAt: 5,
              status: product.quantity === 0 ? 'OUT_OF_STOCK' : product.quantity <= 5 ? 'LOW_STOCK' : 'IN_STOCK',
            },
          },
        },
      });
      created++;
      if (created % 10 === 0 || created === productsToCreate.length) {
        process.stdout.write(`\r   Creating products: ${created}/${productsToCreate.length}`);
      }
    }
    console.log(`\n   ✓ Created ${productsToCreate.length} products (with images, specs, inventory)`);
  }

  // 5. Update existing products + replace images/specs
  if (productsToUpdate.length) {
    let updated = 0;
    for (const { id, product } of productsToUpdate) {
      const categoryId = catIdBySlug.get(product.categorySlug)!;
      const brandId = brandIdBySlug.get(product.brandSlug) ?? null;
      await prisma.product.update({
        where: { id },
        data: {
          name: product.name, slug: product.slug, description: product.description,
          modelNumber: product.modelNumber, categoryId, brandId,
          price: new Prisma.Decimal(product.price),
          compareAtPrice: product.compareAtPrice != null ? new Prisma.Decimal(product.compareAtPrice) : null,
          status: product.status as 'ACTIVE' | 'INACTIVE',
          storefrontVisible: true, isTestFixture: false,
        },
      });
      // Replace images and specs for updated products
      await prisma.productImage.deleteMany({ where: { productId: id } });
      await prisma.productImage.createMany({
        data: product.images.map(img => ({
          productId: id, url: img.url, altText: img.altText, sortOrder: img.sortOrder,
          isPrimary: img.isPrimary, mediaState: 'PUBLISHED', storageProvider: 'LEGACY_LOCAL',
        })),
      });
      await prisma.productSpecification.deleteMany({ where: { productId: id } });
      await prisma.productSpecification.createMany({
        data: product.specifications.map(s => ({ productId: id, group: s.group, name: s.name, value: s.value, sortOrder: s.sortOrder })),
      });
      // Upsert inventory (preserve existing quantity)
      const existingInv = await prisma.inventory.findUnique({ where: { productId: id } });
      if (!existingInv) {
        await prisma.inventory.create({
          data: {
            productId: id, quantity: product.quantity, lowStockAt: 5,
            status: product.quantity === 0 ? 'OUT_OF_STOCK' : product.quantity <= 5 ? 'LOW_STOCK' : 'IN_STOCK',
          },
        });
      }
      updated++;
    }
    console.log(`   ✓ Updated ${productsToUpdate.length} products`);
  }

  // 6. Final count verification
  const [finalProducts, finalCategories] = await Promise.all([
    prisma.product.count({ where: { storefrontVisible: true, status: 'ACTIVE', isTestFixture: false } }),
    prisma.category.count({ where: { isActive: true } }),
  ]);

  console.log('\n✅ Import complete!');
  console.log(`   Active visible products: ${finalProducts}`);
  console.log(`   Active categories:       ${finalCategories}`);
  console.log('\n   Image storage:  LEGACY_LOCAL (paths served from Vercel frontend static assets)');
  console.log('   Verify catalog: https://electrohub-commerce.vercel.app');
  console.log('   Verify API:     https://electrohub-api-0ub1.onrender.com/api/products');
  console.log('   Verify API:     https://electrohub-api-0ub1.onrender.com/api/categories');
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n🚀 ElectroHub Production Catalog Import');
  console.log('=========================================');
  console.log(`   Target:   supabase:${APPROVED_PROJECT}/postgres`);
  console.log(`   Host:     ${runtimeUrl.hostname}:${runtimeUrl.port || 5432}`);
  console.log(`   TLS CA:   ${caPath ?? '(system trust store)'}`);
  console.log(`   Apply:    ${apply}`);

  if (!apply) {
    console.log('\n⚠️  DRY-RUN mode — no data will be written.');
    console.log('   Review the plan, then rerun with --apply to execute.\n');
  }

  await runImport();
}

main()
  .catch(err => {
    console.error('\n❌ Import failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
