import sharp from "sharp";
import { buildS3ImageUrl, downloadFile, fileExists, isLocalEnvironment, uploadFile } from "./s3";

/**
 * Small display copies of listing images.
 *
 * Every listing image should have a 300px `-thumb.webp` (~12 KB) and an
 * 800px `-medium.webp` (~70 KB) next to the original. Grids, rails and the
 * app's listing page load those; only the zoom view loads the original.
 *
 * Seller photos uploaded on the web and via /api/v1/uploads/finalize already
 * get them. AI covers did not (a ~2.3 MB PNG was used as thumb AND medium),
 * and listings published from drafts dropped the variants that finalize had
 * made, so the API fell back to the full original. That made AI-cover tiles
 * 30-200x heavier than photo tiles.
 *
 * Naming is deterministic — the original's key with its extension replaced
 * by `-thumb.webp` / `-medium.webp` — matching what finalize already writes
 * for drafts, so existing variants are found instead of regenerated. (Web
 * uploads use `<id>-original.<ext>` + `<id>-thumb.webp`; that pattern is
 * handled too.)
 */

export const THUMB_WIDTH = 300;
export const MEDIUM_WIDTH = 800;

export type ImageVariants = { thumbUrl: string | null; mediumUrl: string | null };

/** Variant keys for an original key. */
export function variantKeysFor(key: string): { thumbKey: string; mediumKey: string } {
  const base = key.replace(/-original(\.[a-z0-9]+)$/i, "$1").replace(/\.[a-z0-9]+$/i, "");
  return { thumbKey: `${base}-thumb.webp`, mediumKey: `${base}-medium.webp` };
}

/**
 * Object key for one of our own image URLs, or null for anything else
 * (external URLs are never fetched). Handles the default S3 URL shape, a
 * custom public base URL, and dev-mode relative `/key` URLs.
 */
export function keyFromImageUrl(url: string, bucket: string): string | null {
  if (!url) return null;
  if (url.startsWith("/")) return isLocalEnvironment ? url.slice(1) : null;
  const custom = process.env.AWS_S3_PUBLIC_BASE_URL || process.env.S3_PUBLIC_BASE_URL;
  if (custom) {
    const base = custom.replace(/\/$/, "") + "/";
    if (url.startsWith(base)) return decodeURIComponent(url.slice(base.length).split("?")[0]);
  }
  try {
    // Virtual-hosted S3 URLs for OUR bucket only:
    // <bucket>.s3.amazonaws.com or <bucket>.s3.<region>.amazonaws.com
    const u = new URL(url);
    const host = u.hostname;
    if (host.startsWith(`${bucket}.s3.`) && host.endsWith(".amazonaws.com")) {
      return decodeURIComponent(u.pathname.replace(/^\//, ""));
    }
  } catch {
    return null;
  }
  return null;
}

/** Resize an image buffer into both variants and upload them. */
export async function makeImageVariants(buffer: Buffer, key: string, bucket: string): Promise<ImageVariants> {
  const { thumbKey, mediumKey } = variantKeysFor(key);
  let thumbUrl: string | null = null;
  let mediumUrl: string | null = null;
  try {
    const thumb = await sharp(buffer)
      .rotate()
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .webp({ quality: 78, effort: 4 })
      .toBuffer();
    await uploadFile(thumb, thumbKey, "image/webp", bucket);
    thumbUrl = buildS3ImageUrl(thumbKey, bucket);
  } catch (err) {
    console.warn("[image-variants] thumb failed", { key, err });
  }
  try {
    const medium = await sharp(buffer)
      .rotate()
      .resize({ width: MEDIUM_WIDTH, withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer();
    await uploadFile(medium, mediumKey, "image/webp", bucket);
    mediumUrl = buildS3ImageUrl(mediumKey, bucket);
  } catch (err) {
    console.warn("[image-variants] medium failed", { key, err });
  }
  return { thumbUrl, mediumUrl };
}

/**
 * Variants for an existing image URL: reuse them if they're already in the
 * bucket, otherwise download the original once and create them. Never
 * throws — on any failure it returns nulls and the API keeps falling back
 * to the original, exactly as before.
 */
export async function ensureImageVariants(url: string, bucket: string): Promise<ImageVariants> {
  const none: ImageVariants = { thumbUrl: null, mediumUrl: null };
  try {
    const key = keyFromImageUrl(url, bucket);
    if (!key) return none;
    const { thumbKey, mediumKey } = variantKeysFor(key);
    const [hasThumb, hasMedium] = await Promise.all([fileExists(thumbKey, bucket), fileExists(mediumKey, bucket)]);
    if (hasThumb && hasMedium) {
      return { thumbUrl: buildS3ImageUrl(thumbKey, bucket), mediumUrl: buildS3ImageUrl(mediumKey, bucket) };
    }
    const original = await downloadFile(key, bucket);
    if (!original) return none;
    return await makeImageVariants(original, key, bucket);
  } catch (err) {
    console.warn("[image-variants] ensure failed", { url, err });
    return none;
  }
}

/** ensureImageVariants for several URLs, a few at a time. */
export async function ensureImageVariantsForUrls(urls: string[], bucket: string): Promise<Map<string, ImageVariants>> {
  const out = new Map<string, ImageVariants>();
  const unique = [...new Set(urls)];
  for (let i = 0; i < unique.length; i += 3) {
    const batch = unique.slice(i, i + 3);
    const results = await Promise.all(batch.map((u) => ensureImageVariants(u, bucket)));
    batch.forEach((u, j) => out.set(u, results[j]));
  }
  return out;
}
