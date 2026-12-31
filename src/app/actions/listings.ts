"use server";

import { randomUUID } from "crypto";
import sharp from "sharp";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { buildS3ImageUrl, getS3BucketName, s3, uploadFile, deleteS3Directory } from "@/lib/s3";
import { ensureImageVariantsForUrls } from "@/lib/image-variants";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { validateListingTaxonomy } from "@/lib/taxonomyValidation";
import { getUserSlugMap } from "@/lib/user-slugs";

const MAX_LISTING_IMAGES = 6;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 36 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function logCreateListingReject(reason: string, details?: Record<string, unknown>) {
    console.error("[createListing] rejected:", reason, details ?? {});
}

function extractImagesFromFormData(formData: FormData) {
    const files = formData
        .getAll("images")
        .filter((item): item is File => item instanceof File && item.size > 0);
    const legacyImage = formData.get("image");

    return files.length > 0
        ? files
        : legacyImage instanceof File && legacyImage.size > 0
            ? [legacyImage]
            : [];
}

function extractGeneratedImageUrlsFromFormData(formData: FormData) {
    return formData
        .getAll("generatedImageUrls")
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function extractKeptDraftPhotoUrlsFromFormData(formData: FormData) {
    return formData
        .getAll("keptDraftPhotoUrls")
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function getFileExtension(image: File) {
    const originalName = image.name || "upload";
    const filenameParts = originalName.split(".");
    const extFromName = filenameParts.length > 1 ? filenameParts.pop()?.toLowerCase() : "";
    const extFromMime =
        image.type === "image/jpeg" ? "jpg" :
            image.type === "image/png" ? "png" :
                image.type === "image/webp" ? "webp" :
                    image.type === "image/gif" ? "gif" : "bin";

    return extFromName && /^[a-z0-9]+$/.test(extFromName) ? extFromName : extFromMime;
}

async function uploadImagesForListing({
    listingId,
    images,
    bucket,
}: {
    listingId: string;
    images: File[];
    bucket: string;
}) {
    const uploadedImages: {
        id: string;
        imageUrl: string;
        thumbUrl: string | null;
        mediumUrl: string | null;
        imageOrder: number;
    }[] = [];

    for (const [index, image] of images.entries()) {
        const imageId = randomUUID();
        const ext = getFileExtension(image);
        const key = `listings/${listingId}/${imageId}-original.${ext}`;
        const thumbKey = `listings/${listingId}/${imageId}-thumb.webp`;
        const mediumKey = `listings/${listingId}/${imageId}-medium.webp`;

        const bytes = await image.arrayBuffer();
        const buffer = Buffer.from(bytes);
        let thumbUrl: string | null = null;
        let mediumUrl: string | null = null;

        await uploadFile(buffer, key, image.type || "application/octet-stream", bucket);

        try {
            const thumbBuffer = await sharp(buffer)
                .rotate()
                .resize({ width: 300, withoutEnlargement: true })
                .webp({ quality: 78, effort: 4 })
                .toBuffer();

            await uploadFile(thumbBuffer, thumbKey, "image/webp", bucket);
            thumbUrl = buildS3ImageUrl(thumbKey, bucket);
        } catch (error) {
            console.warn(`Thumb generation/upload failed for listing ${listingId} image ${imageId}:`, error);
        }

        try {
            const mediumBuffer = await sharp(buffer)
                .rotate()
                .resize({ width: 800, withoutEnlargement: true })
                .webp({ quality: 82, effort: 4 })
                .toBuffer();

            await uploadFile(mediumBuffer, mediumKey, "image/webp", bucket);
            mediumUrl = buildS3ImageUrl(mediumKey, bucket);
        } catch (error) {
            console.warn(`Medium generation/upload failed for listing ${listingId} image ${imageId}:`, error);
        }

        uploadedImages.push({
            id: imageId,
            imageUrl: buildS3ImageUrl(key, bucket),
            thumbUrl,
            mediumUrl,
            imageOrder: index + 1,
        });
    }

    return uploadedImages;
}

/**
 * Creates a new product listing.
 */
export async function createListing(formData: FormData) {
    const session = await auth();
    if (!session?.user?.id) {
        logCreateListingReject("unauthenticated");
        return { error: "You must be logged in to create a listing." };
    }

    const title = formData.get("title") as string;
    const description = formData.get("description") as string;
    const priceStr = formData.get("price") as string;
    const style = formData.get("style") as string;
    const category = formData.get("category") as string;
    const subcategoryRaw = formData.get("subcategory") as string;
    const typeRaw = formData.get("type") as string;
    const condition = formData.get("condition") as string;
    const brand = formData.get("brand") as string;
    const size = formData.get("size") as string;
    const images = extractImagesFromFormData(formData);
    const generatedImageUrls = extractGeneratedImageUrlsFromFormData(formData);
    const keptDraftPhotoUrls = extractKeptDraftPhotoUrlsFromFormData(formData);
    const totalPhotoCount = images.length + generatedImageUrls.length + keptDraftPhotoUrls.length;

    if (!title || !description || !priceStr || !style || !category || !condition || !size || totalPhotoCount === 0) {
        logCreateListingReject("missing_required_fields", {
            userId: session.user.id,
            hasTitle: Boolean(title),
            hasDescription: Boolean(description),
            hasPrice: Boolean(priceStr),
            hasStyle: Boolean(style),
            hasCategory: Boolean(category),
            hasCondition: Boolean(condition),
            hasSize: Boolean(size),
            imageCount: totalPhotoCount,
        });
        return { error: "Title, description, price, style, category, condition, size, and at least one image are required." };
    }

    if (totalPhotoCount > MAX_LISTING_IMAGES) {
        logCreateListingReject("too_many_images", { userId: session.user.id, imageCount: totalPhotoCount });
        return { error: "You can upload a maximum of 6 images per listing." };
    }

    const totalImageBytes = images.reduce((total, image) => total + image.size, 0);
    if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) {
        logCreateListingReject("total_image_size_too_large", {
            userId: session.user.id,
            totalImageBytes,
            maxBytes: MAX_TOTAL_IMAGE_BYTES,
        });
        return { error: "Total image upload size is too large. Please keep all images under 18MB combined." };
    }

    for (const image of images) {
        if (!ALLOWED_IMAGE_TYPES.has(image.type)) {
            logCreateListingReject("invalid_image_type", {
                userId: session.user.id,
                imageType: image.type,
                imageName: image.name,
            });
            return { error: "Only JPEG, PNG, WEBP, and GIF images are allowed." };
        }
        if (image.size > MAX_IMAGE_BYTES) {
            logCreateListingReject("image_size_too_large", {
                userId: session.user.id,
                imageName: image.name,
                imageSize: image.size,
                maxBytes: MAX_IMAGE_BYTES,
            });
            return { error: "One or more images are larger than 10MB." };
        }
    }

    const price = parseFloat(priceStr);
    if (isNaN(price) || price <= 0) {
        logCreateListingReject("invalid_price", { userId: session.user.id, rawPrice: priceStr });
        return { error: "Please enter a valid price." };
    }

    const taxonomyValidation = validateListingTaxonomy({
        style,
        category,
        subcategory: subcategoryRaw,
        type: typeRaw,
    });
    if (!taxonomyValidation.ok) {
        logCreateListingReject("invalid_taxonomy", {
            userId: session.user.id,
            style,
            category,
            subcategory: subcategoryRaw,
            type: typeRaw,
            message: taxonomyValidation.message,
        });
        return { error: taxonomyValidation.message };
    }

    const userId = session.user.id;

    try {
        // Upload image to S3
        const bucket = getS3BucketName();
        if (!bucket) {
            logCreateListingReject("missing_s3_bucket", { userId: session.user.id });
            return { error: "S3 bucket is not configured. Set AWS_S3_BUCKET_NAME." };
        }

        const listingId = randomUUID();
        const uploadedImages = await uploadImagesForListing({ listingId, images, bucket });

        // Build the listingImages array. If the client sent an explicit
        // `itemOrder` (unified draft + new uploads from the create form), honor
        // it so the seller's drag-arranged order is preserved. Otherwise fall
        // back to the legacy grouping: resumed-draft photos, then AI cover URLs,
        // then freshly uploaded photos.
        const itemOrderRaw = formData.get("itemOrder") as string | null;
        let itemOrder: Array<{ kind: "draft" | "new"; url?: string; index?: number }> | null = null;
        if (itemOrderRaw) {
            try {
                const parsed = JSON.parse(itemOrderRaw);
                if (Array.isArray(parsed)) itemOrder = parsed;
            } catch {
                itemOrder = null;
            }
        }

        const newImage = (url: string) => ({
            id: randomUUID(),
            imageUrl: url,
            thumbUrl: null,
            mediumUrl: null,
        });

        const listingImages: Array<{
            id: string;
            imageUrl: string;
            thumbUrl: string | null;
            mediumUrl: string | null;
            imageOrder: number;
        }> = [];

        // AI-generated cover photo(s) always go first — when a seller generates
        // a studio cover we treat it as the cover. The user's drag-arranged
        // grid and any draft/new uploads follow it. This matches buyer
        // expectations: the polished AI cover is the first thing they see in
        // browse/Home rails.
        const aiCoverOffset = generatedImageUrls.length;
        generatedImageUrls.forEach((url, i) => {
            listingImages.push({ ...newImage(url), imageOrder: i + 1 });
        });

        if (itemOrder && itemOrder.length === keptDraftPhotoUrls.length + uploadedImages.length) {
            // Unified order: place each draft url or new upload at its requested
            // position, shifted by the AI cover slot(s).
            itemOrder.forEach((entry, position) => {
                if (entry.kind === "draft" && entry.url && keptDraftPhotoUrls.includes(entry.url)) {
                    listingImages.push({ ...newImage(entry.url), imageOrder: aiCoverOffset + position + 1 });
                } else if (entry.kind === "new" && typeof entry.index === "number" && uploadedImages[entry.index]) {
                    listingImages.push({ ...uploadedImages[entry.index], imageOrder: aiCoverOffset + position + 1 });
                }
            });
        } else {
            // Legacy ordering: AI covers (already placed above) → kept drafts → new uploads.
            keptDraftPhotoUrls.forEach((url, i) => {
                listingImages.push({ ...newImage(url), imageOrder: aiCoverOffset + i + 1 });
            });
            uploadedImages.forEach((img, i) => {
                listingImages.push({ ...img, imageOrder: aiCoverOffset + keptDraftPhotoUrls.length + i + 1 });
            });
        }

        const coverImage = listingImages[0]?.imageUrl;
        if (!coverImage) {
            logCreateListingReject("no_cover_image", { userId: session.user.id, listingId });
            return { error: "No valid image was uploaded." };
        }

        // AI covers and draft photos arrive as bare URLs. Attach their small
        // display copies (thumb/medium webp) — found if they already exist,
        // created otherwise — so tiles don't load the full original.
        const bareUrls = listingImages.filter((img) => !img.thumbUrl || !img.mediumUrl).map((img) => img.imageUrl);
        if (bareUrls.length > 0) {
            const variants = await ensureImageVariantsForUrls(bareUrls, bucket);
            for (const img of listingImages) {
                const v = variants.get(img.imageUrl);
                if (!v) continue;
                img.thumbUrl = img.thumbUrl ?? v.thumbUrl;
                img.mediumUrl = img.mediumUrl ?? v.mediumUrl;
            }
        }

        // 3. Save listing and listing images to database
        await prisma.$transaction(async (tx) => {
            await tx.listing.create({
                data: {
                    id: listingId,
                    user_id: userId,
                    title,
                    description,
                    price,
                    style: taxonomyValidation.normalized.style,
                    category: taxonomyValidation.normalized.category,
                    subcategory: taxonomyValidation.normalized.subcategory,
                    type: taxonomyValidation.normalized.type,
                    condition: condition || null,
                    brand: brand || null,
                    size: size || null,
                    image_url: coverImage,
                    status: "AVAILABLE",
                    moderation_status: "PENDING",
                }
            });

            await tx.listingImage.createMany({
                data: listingImages.map((img) => ({
                    id: img.id,
                    listingId,
                    imageUrl: img.imageUrl,
                    thumbUrl: img.thumbUrl,
                    mediumUrl: img.mediumUrl,
                    imageOrder: img.imageOrder,
                })),
            });
        });

    } catch (error) {
        console.error("Create listing error:", {
            userId: session.user.id,
            message: error instanceof Error ? error.message : String(error),
            error,
        });
        return { error: "An unexpected error occurred while creating the listing." };
    }

    // Return success to the client instead of redirecting because redirect throws an error
    return { success: true };
}

export async function updateListing(listingId: string, formData: FormData) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "You must be logged in to update a listing." };
    }

    if (!listingId) {
        return { error: "Listing ID is required." };
    }

    const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: { id: true, user_id: true, status: true, moderation_status: true },
    });

    if (!listing || listing.user_id !== session.user.id) {
        return { error: "Listing not found or you do not have permission to edit it." };
    }
    if (listing.status === "SOLD") {
        return { error: "Sold listings cannot be edited." };
    }

    const title = String(formData.get("title") || "").trim();
    const description = String(formData.get("description") || "").trim();
    const priceStr = String(formData.get("price") || "").trim();
    const style = String(formData.get("style") || "").trim();
    const category = String(formData.get("category") || "").trim();
    const subcategoryRaw = String(formData.get("subcategory") || "").trim();
    const typeRaw = String(formData.get("type") || "").trim();
    const condition = String(formData.get("condition") || "").trim();
    const brand = String(formData.get("brand") || "").trim();
    const size = String(formData.get("size") || "").trim();

    if (!title || !description || !priceStr || !style || !category || !condition || !size) {
        return { error: "Title, description, price, style, category, condition, and size are required." };
    }

    const price = parseFloat(priceStr);
    if (isNaN(price) || price <= 0) {
        return { error: "Please enter a valid price." };
    }

    const taxonomyValidation = validateListingTaxonomy({
        style,
        category,
        subcategory: subcategoryRaw,
        type: typeRaw,
    });
    if (!taxonomyValidation.ok) {
        return { error: taxonomyValidation.message };
    }

    try {
        const isRejected = listing.moderation_status === "REJECTED";

        await prisma.listing.update({
            where: { id: listingId },
            data: {
                title,
                description,
                price,
                style: taxonomyValidation.normalized.style,
                category: taxonomyValidation.normalized.category,
                subcategory: taxonomyValidation.normalized.subcategory,
                type: taxonomyValidation.normalized.type,
                condition: condition || null,
                brand: brand || null,
                size: size || null,
                ...(isRejected ? { moderation_status: "PENDING", rejection_reason: null } : {}),
            },
        });

        revalidatePath("/sell");
        revalidatePath("/browse");
        revalidatePath(`/listings/${listingId}`);
        const slugMap = await getUserSlugMap();
        const slug = slugMap.get(session.user.id);
        revalidatePath(`/${session.user.id}`);
        if (slug) revalidatePath(`/${slug}`);
        return { success: true };
    } catch (error) {
        console.error("Update listing error:", error);
        return { error: "An unexpected error occurred while updating the listing." };
    }
}

/**
 * Replaces a listing's images while keeping strict listing ownership.
 * Images are ordered by upload sequence and the first image becomes cover.
 */
export async function replaceListingImages(listingId: string, formData: FormData) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "You must be logged in to edit listing images." };
    }

    if (!listingId) {
        return { error: "Listing ID is required." };
    }

    // Parse kept existing images
    const keptImagesRaw = formData.get("keptImages") as string;
    const keptImages = keptImagesRaw ? JSON.parse(keptImagesRaw) : [];

    // Parse newly uploaded images
    const images = extractImagesFromFormData(formData);

    const totalImagesCount = keptImages.length + images.length;
    if (totalImagesCount === 0) {
        return { error: "At least one image is required." };
    }
    if (totalImagesCount > MAX_LISTING_IMAGES) {
        return { error: "You can upload a maximum of 6 images per listing." };
    }

    if (images.length > 0) {
        const totalImageBytes = images.reduce((total, image) => total + image.size, 0);
        if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) {
            return { error: "Total image upload size is too large. Please keep all images under 18MB combined." };
        }
        for (const image of images) {
            if (!ALLOWED_IMAGE_TYPES.has(image.type)) {
                return { error: "Only JPEG, PNG, WEBP, and GIF images are allowed." };
            }
            if (image.size > MAX_IMAGE_BYTES) {
                return { error: "One or more images are larger than 10MB." };
            }
        }
    }

    const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: { id: true, user_id: true },
    });

    if (!listing || listing.user_id !== session.user.id) {
        return { error: "Listing not found or you do not have permission to edit it." };
    }

    const bucket = getS3BucketName();
    if (!bucket) {
        return { error: "S3 bucket is not configured. Set AWS_S3_BUCKET_NAME." };
    }

    try {
        // Upload new images to S3 if there are any
        const uploadedImages = images.length > 0
            ? await uploadImagesForListing({ listingId, images, bucket })
            : [];

        // Build combined data array
        const combinedData: {
            id: string;
            listingId: string;
            imageUrl: string;
            thumbUrl: string | null;
            mediumUrl: string | null;
            imageOrder: number;
        }[] = [];

        // Honor an explicit per-item order if the client sent one (unified
        // drag-and-drop edit grid). Each entry is either `{kind:"existing",id}`
        // or `{kind:"new",index}`. Falls back to "kept first then new" when
        // the field is missing so older clients keep working.
        const itemOrderRaw = formData.get("itemOrder") as string | null;
        let itemOrder: Array<{ kind: "existing" | "new"; id?: string; index?: number }> | null = null;
        if (itemOrderRaw) {
            try {
                const parsed = JSON.parse(itemOrderRaw);
                if (Array.isArray(parsed)) itemOrder = parsed;
            } catch {
                itemOrder = null;
            }
        }

        if (itemOrder && itemOrder.length === keptImages.length + uploadedImages.length) {
            const keptById = new Map<string, (typeof keptImages)[number]>(
                keptImages.map((img: { id: string }) => [img.id, img])
            );
            itemOrder.forEach((entry, position) => {
                if (entry.kind === "existing" && entry.id) {
                    const img = keptById.get(entry.id);
                    if (img) {
                        combinedData.push({
                            id: img.id,
                            listingId,
                            imageUrl: img.imageUrl,
                            thumbUrl: img.thumbUrl || null,
                            mediumUrl: img.mediumUrl || null,
                            imageOrder: position,
                        });
                    }
                } else if (entry.kind === "new" && typeof entry.index === "number") {
                    const img = uploadedImages[entry.index];
                    if (img) {
                        combinedData.push({
                            id: img.id,
                            listingId,
                            imageUrl: img.imageUrl,
                            thumbUrl: img.thumbUrl || null,
                            mediumUrl: img.mediumUrl || null,
                            imageOrder: position,
                        });
                    }
                }
            });
        } else {
            // Legacy path: kept images first (in their array order), then new uploads.
            keptImages.forEach((img: { id: string; imageUrl: string; thumbUrl?: string | null; mediumUrl?: string | null }, idx: number) => {
                combinedData.push({
                    id: img.id,
                    listingId,
                    imageUrl: img.imageUrl,
                    thumbUrl: img.thumbUrl || null,
                    mediumUrl: img.mediumUrl || null,
                    imageOrder: idx,
                });
            });
            uploadedImages.forEach((img, idx: number) => {
                combinedData.push({
                    id: img.id,
                    listingId,
                    imageUrl: img.imageUrl,
                    thumbUrl: img.thumbUrl || null,
                    mediumUrl: img.mediumUrl || null,
                    imageOrder: keptImages.length + idx,
                });
            });
        }

        const coverImage = combinedData[0]?.imageUrl;
        if (!coverImage) {
            return { error: "No valid image was provided." };
        }

        await prisma.$transaction(async (tx) => {
            // Delete all previous image links in the DB
            await tx.listingImage.deleteMany({ where: { listingId } });
            
            // Create fresh records for the combined image set
            await tx.listingImage.createMany({
                data: combinedData,
            });

            // Update cover image URL and set status to PENDING
            await tx.listing.update({
                where: { id: listingId },
                data: {
                    image_url: coverImage,
                    moderation_status: "PENDING"
                },
            });
        });

        return { success: true };
    } catch (error) {
        console.error("Replace listing images error:", error);
        return { error: "An unexpected error occurred while updating listing images." };
    }
}

export async function deleteListing(listingId: string) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "You must be logged in to delete a listing." };
    }

    if (!listingId) {
        return { error: "Listing ID is required." };
    }

    const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: { id: true, user_id: true },
    });

    if (!listing || listing.user_id !== session.user.id) {
        return { error: "Listing not found or you do not have permission to delete it." };
    }

    const purchasesCount = await prisma.purchase.count({
        where: { listing_id: listingId },
    });
    if (purchasesCount > 0) {
        return { error: "This listing cannot be deleted because it already has purchases." };
    }

    const bucket = getS3BucketName();
    if (!bucket) {
        return { error: "S3 bucket is not configured. Set AWS_S3_BUCKET_NAME." };
    }

    const prefix = `listings/${listingId}/`;

    try {
        try {
            await deleteS3Directory(prefix, bucket);
        } catch (s3Error) {
            console.error("Failed to delete images from S3 for listing:", listingId, s3Error);
            // Non-fatal, proceed with database deletion so the user isn't blocked
        }

        // Best-effort cart cleanup. If cart model/table is unavailable in a running env,
        // do not block listing deletion.
        try {
            const cartDelegate = (prisma as unknown as {
                cartItem?: { deleteMany: (args: unknown) => Promise<unknown> };
            }).cartItem;
            if (cartDelegate) {
                await cartDelegate.deleteMany({
                    where: { listing_id: listingId },
                });
            }
        } catch (cartDeleteError) {
            console.error("Cart cleanup skipped for listing:", listingId, cartDeleteError);
        }

        await prisma.$transaction(async (tx) => {
            // Explicitly delete related listing images; listing delete removes the listing itself.
            await tx.listingImage.deleteMany({
                where: { listingId: listingId },
            });
            await tx.listing.delete({
                where: { id: listingId },
            });
        });

        revalidatePath("/sell");
        revalidatePath("/browse");
        revalidatePath("/dashboard/listings");

        return { success: true };
    } catch (error) {
        console.error("Delete listing error:", error);
        return { error: "An unexpected error occurred while deleting the listing." };
    }
}

export async function getListingImages(listingId: string) {
    try {
        const images = await prisma.listingImage.findMany({
            where: { listingId },
            orderBy: { imageOrder: "asc" },
            select: { id: true, imageUrl: true, thumbUrl: true, mediumUrl: true, imageOrder: true }
        });
        return images;
    } catch (error) {
        console.error("Failed to get listing images:", error);
        return [];
    }
}

/**
 * Upload product photos to a per-draft S3 prefix so a "Save as Draft"
 * persists the actual image bytes (File objects can't be JSON-serialized).
 * Returns the public S3 URLs in upload order. Drafts skip thumb/medium
 * generation — Next.js Image optimizer handles resizing for thumbnail
 * rendering in the Draft tab; thumbs get reconciled when the draft is
 * published (createListing leaves thumbUrl/mediumUrl null, matching the
 * existing generatedImageUrls path).
 */
export async function uploadDraftPhotos(formData: FormData) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "You must be logged in to save a draft." };
    }

    const draftId = String(formData.get("draftId") || "").trim();
    if (!draftId) {
        return { error: "draftId is required." };
    }

    const images = extractImagesFromFormData(formData);
    if (images.length === 0) {
        return { urls: [] };
    }
    if (images.length > MAX_LISTING_IMAGES) {
        return { error: "You can save a maximum of 6 photos per draft." };
    }
    const totalBytes = images.reduce((sum, img) => sum + img.size, 0);
    if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
        return { error: "Total photo size is too large. Keep all photos under 18MB combined." };
    }
    for (const image of images) {
        if (!ALLOWED_IMAGE_TYPES.has(image.type)) {
            return { error: "Only JPEG, PNG, WEBP, and GIF photos are allowed." };
        }
        if (image.size > MAX_IMAGE_BYTES) {
            return { error: "One or more photos exceed the 10MB limit." };
        }
    }

    const bucket = getS3BucketName();
    if (!bucket) {
        return { error: "S3 bucket is not configured. Set AWS_S3_BUCKET_NAME." };
    }

    try {
        const urls: string[] = [];
        for (const [index, image] of images.entries()) {
            const ext = getFileExtension(image);
            const key = `drafts/${session.user.id}/${draftId}/${index}-${randomUUID()}.${ext}`;
            const bytes = await image.arrayBuffer();
            await uploadFile(Buffer.from(bytes), key, image.type || "application/octet-stream", bucket);
            urls.push(buildS3ImageUrl(key, bucket));
        }
        return { urls };
    } catch (error) {
        // Log the full error server-side, and surface the AWS error code + a
        // short message to the client so the Save-as-Draft toast actually
        // tells the seller what went wrong (e.g. AccessDenied → S3 IAM /
        // bucket policy doesn't allow PutObject on drafts/*).
        console.error("Upload draft photos error:", error);
        const awsName = (error as { name?: string } | null)?.name;
        const awsMessage = (error as { message?: string } | null)?.message;
        const detail = awsName ? `${awsName}${awsMessage ? `: ${awsMessage}` : ""}` : awsMessage;
        return {
            error: detail
                ? `Could not save draft photos (${detail}).`
                : "An unexpected error occurred while saving the draft photos.",
        };
    }
}

/**
 * Best-effort cleanup of all photos under a given draft's S3 prefix. Called
 * when the seller deletes a draft from the Draft tab. Does NOT touch
 * localStorage — that's the caller's job.
 */
// --- DB-backed draft listings ---

export type DraftRecord = {
    id: string;
    title: string;
    style: string;
    category: string;
    subcategory: string;
    listingType: string;
    price: string;
    brand: string;
    description: string;
    condition: string;
    size: string;
    measurements: string;
    photoUrls: string[];
    generatedImageUrls: string[];
    savedAt: number;
};

export type DraftInput = Omit<DraftRecord, "id" | "savedAt"> & {
    id?: string | null;
};

type DraftRow = {
    id: string;
    user_id: string;
    title: string | null;
    style: string | null;
    category: string | null;
    subcategory: string | null;
    type: string | null;
    price: string | null;
    brand: string | null;
    description: string | null;
    condition: string | null;
    size: string | null;
    measurements: string | null;
    photo_urls: string[];
    generated_image_urls: string[];
    updated_at: Date;
};

function toDraftRecord(row: DraftRow): DraftRecord {
    return {
        id: row.id,
        title: row.title ?? "",
        style: row.style ?? "",
        category: row.category ?? "",
        subcategory: row.subcategory ?? "",
        listingType: row.type ?? "",
        price: row.price ?? "",
        brand: row.brand ?? "",
        description: row.description ?? "",
        condition: row.condition ?? "",
        size: row.size ?? "",
        measurements: row.measurements ?? "",
        photoUrls: row.photo_urls,
        generatedImageUrls: row.generated_image_urls,
        savedAt: row.updated_at.getTime(),
    };
}

export async function listMyDrafts(): Promise<{ drafts: DraftRecord[] } | { error: string }> {
    const session = await auth();
    if (!session?.user?.id) return { error: "You must be logged in." };
    try {
        const rows = (await prisma.draft.findMany({
            where: { user_id: session.user.id },
            orderBy: { updated_at: "desc" },
        })) as unknown as DraftRow[];
        return { drafts: rows.map(toDraftRecord) };
    } catch (error) {
        console.error("List drafts error:", error);
        return { error: "Failed to load drafts." };
    }
}

export async function saveDraft(input: DraftInput): Promise<{ draft: DraftRecord } | { error: string }> {
    const session = await auth();
    if (!session?.user?.id) return { error: "You must be logged in." };

    const data = {
        title: input.title || null,
        style: input.style || null,
        category: input.category || null,
        subcategory: input.subcategory || null,
        type: input.listingType || null,
        price: input.price || null,
        brand: input.brand || null,
        description: input.description || null,
        condition: input.condition || null,
        size: input.size || null,
        measurements: input.measurements || null,
        photo_urls: input.photoUrls,
        generated_image_urls: input.generatedImageUrls,
    };

    try {
        if (input.id) {
            // Upsert: the client generates a draft id up-front so it can
            // upload photos to drafts/<userId>/<draftId>/ on S3 BEFORE the DB
            // row exists. If a row with this id already exists, verify
            // ownership and update; otherwise create with the given id.
            const existing = await prisma.draft.findUnique({ where: { id: input.id } });
            if (existing && existing.user_id !== session.user.id) {
                return { error: "Draft not found." };
            }
            const saved = existing
                ? ((await prisma.draft.update({
                      where: { id: input.id },
                      data,
                  })) as unknown as DraftRow)
                : ((await prisma.draft.create({
                      data: { id: input.id, ...data, user_id: session.user.id },
                  })) as unknown as DraftRow);
            return { draft: toDraftRecord(saved) };
        }
        // No id provided — let Prisma generate one.
        const created = (await prisma.draft.create({
            data: { ...data, user_id: session.user.id },
        })) as unknown as DraftRow;
        return { draft: toDraftRecord(created) };
    } catch (error) {
        console.error("Save draft error:", error);
        return { error: "Failed to save draft." };
    }
}

/**
 * Full delete — removes the draft row AND the S3 photos under
 * drafts/<userId>/<draftId>/. Used when the seller explicitly deletes a
 * draft from the Draft tab.
 */
export async function deleteDraft(draftId: string): Promise<{ success: true } | { error: string }> {
    const session = await auth();
    if (!session?.user?.id) return { error: "You must be logged in." };
    if (!draftId) return { error: "draftId is required." };
    const bucket = getS3BucketName();
    if (!bucket) return { error: "S3 bucket is not configured." };

    try {
        const existing = await prisma.draft.findUnique({ where: { id: draftId } });
        if (existing && existing.user_id === session.user.id) {
            await prisma.draft.delete({ where: { id: draftId } });
        }
        await deleteS3Directory(`drafts/${session.user.id}/${draftId}/`, bucket);
        return { success: true };
    } catch (error) {
        console.error("Delete draft error:", error);
        return { error: "Failed to delete draft." };
    }
}

/**
 * Row-only delete — removes the draft from the DB but leaves the S3 photos
 * alone. Used after publishing a resumed draft: the photo URLs are now
 * referenced by the new listing's ListingImage rows, so deleting them would
 * break the listing.
 */
export async function clearDraftRecord(draftId: string): Promise<{ success: true } | { error: string }> {
    const session = await auth();
    if (!session?.user?.id) return { error: "You must be logged in." };
    if (!draftId) return { error: "draftId is required." };
    try {
        const existing = await prisma.draft.findUnique({ where: { id: draftId } });
        if (existing && existing.user_id === session.user.id) {
            await prisma.draft.delete({ where: { id: draftId } });
        }
        return { success: true };
    } catch (error) {
        console.error("Clear draft record error:", error);
        return { error: "Failed to clear draft record." };
    }
}

