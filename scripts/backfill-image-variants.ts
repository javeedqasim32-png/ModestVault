/**
 * Modaire — one-off backfill: give every listing image its small display
 * copies (300px -thumb.webp, 800px -medium.webp) and link them on the
 * ListingImage row.
 *
 * Why: AI covers were stored only as ~2.3 MB PNGs, and listings published
 * from drafts dropped the variants finalize had already made, so the API
 * served the full original as thumbUrl/mediumUrl. Grids and the app's
 * similar-items rail downloaded MBs per tile. See src/lib/image-variants.ts.
 *
 * Safe by default:
 *   - DRY RUN unless --apply is passed: reads only, prints what it would do.
 *   - Only touches rows whose thumbUrl/mediumUrl is missing or equal to the
 *     original. Never modifies or deletes originals; only ADDS webp files
 *     next to them and fills those two columns.
 *   - Reuses variants that already exist in the bucket (no regeneration).
 *   - Idempotent: a second run finds nothing to do.
 *   - Skips URLs that aren't in our bucket.
 *
 * Usage (from the repo root, on the server):
 *   npx tsx scripts/backfill-image-variants.ts                 # dry run
 *   npx tsx scripts/backfill-image-variants.ts --limit 5 --apply   # trial
 *   npx tsx scripts/backfill-image-variants.ts --apply         # everything
 */

// Must be the first import: src/lib/s3 builds its S3 client (credentials,
// region) at import time, so .env has to be loaded before that module runs.
import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { getS3BucketName, fileExists } from "../src/lib/s3";
import { ensureImageVariants, keyFromImageUrl, variantKeysFor } from "../src/lib/image-variants";

const APPLY = process.argv.includes("--apply");
const limitArg = process.argv.indexOf("--limit");
const LIMIT = limitArg > -1 ? Number(process.argv[limitArg + 1]) : undefined;
const CONCURRENCY = 3;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set");
const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

function dbHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "(unparsable)";
  }
}

async function run() {
  const bucket = getS3BucketName();
  if (!bucket) throw new Error("S3 bucket is not configured (AWS_S3_BUCKET_NAME).");

  console.log("=== ListingImage thumb/medium backfill ===");
  console.log(`mode:     ${APPLY ? "APPLY (writes)" : "DRY RUN (no writes)"}`);
  console.log(`database: ${dbHost(connectionString!)}`);
  console.log(`bucket:   ${bucket}${process.env.NODE_ENV === "development" ? " (dev mode: local public/ files)" : ""}`);

  // Rows needing work. Available listings first so the shop improves first.
  const rows = await prisma.$queryRaw<
    { id: string; imageUrl: string; thumbUrl: string | null; mediumUrl: string | null; status: string }[]
  >`
    SELECT li.id, li."imageUrl", li."thumbUrl", li."mediumUrl", l.status
    FROM "ListingImage" li
    JOIN "Listing" l ON l.id = li."listingId"
    WHERE li."thumbUrl" IS NULL OR li."mediumUrl" IS NULL
       OR li."thumbUrl" = li."imageUrl" OR li."mediumUrl" = li."imageUrl"
    ORDER BY (l.status = 'AVAILABLE') DESC, l.created_at DESC, li."imageOrder" ASC
  `;
  const todo = LIMIT ? rows.slice(0, LIMIT) : rows;
  console.log(`rows needing variants: ${rows.length}${LIMIT ? ` (processing first ${todo.length})` : ""}\n`);

  const stats = { linkExisting: 0, generate: 0, notOurs: 0, updated: 0, failed: 0 };

  for (let i = 0; i < todo.length; i += CONCURRENCY) {
    const batch = todo.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (row) => {
        const key = keyFromImageUrl(row.imageUrl, bucket);
        if (!key) {
          stats.notOurs++;
          return;
        }
        if (!APPLY) {
          const { thumbKey, mediumKey } = variantKeysFor(key);
          const [t, m] = await Promise.all([fileExists(thumbKey, bucket), fileExists(mediumKey, bucket)]);
          if (t && m) stats.linkExisting++;
          else stats.generate++;
          return;
        }
        const v = await ensureImageVariants(row.imageUrl, bucket);
        if (!v.thumbUrl || !v.mediumUrl) {
          stats.failed++;
          console.warn(`  failed: row ${row.id}`);
          return;
        }
        await prisma.listingImage.update({
          where: { id: row.id },
          data: { thumbUrl: v.thumbUrl, mediumUrl: v.mediumUrl },
        });
        stats.updated++;
      }),
    );
    const done = Math.min(i + CONCURRENCY, todo.length);
    if (done % 30 === 0 || done === todo.length) console.log(`  ${done}/${todo.length}`);
  }

  console.log("\n=== summary ===");
  if (APPLY) {
    console.log(`updated rows:          ${stats.updated}`);
    console.log(`failed (left as-is):   ${stats.failed}`);
  } else {
    console.log(`variants already exist, just need linking: ${stats.linkExisting}`);
    console.log(`would generate variants:                   ${stats.generate}`);
  }
  console.log(`skipped (not in our bucket):          ${stats.notOurs}`);
  if (!APPLY) console.log("\nDry run only. Re-run with --apply to make these changes.");
}

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
