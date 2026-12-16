import sharp from "sharp";

/**
 * Small private WebP previews used only in gallery cards.
 * Full-resolution source and edited photos remain unchanged.
 */
export function originalThumbnailPath(userId: string, jobId: string) {
  return `thumbnails/${userId}/${jobId}/original.webp`;
}

export function editedThumbnailPath(userId: string, jobId: string, version?: string | null) {
  const suffix = version
    ? `edited-${version.replace(/[^a-zA-Z0-9_-]/g, "")}`
    : "edited";
  return `thumbnails/${userId}/${jobId}/${suffix}.webp`;
}

export function legacyEditedThumbnailPath(userId: string, jobId: string) {
  return `thumbnails/${userId}/${jobId}/edited.webp`;
}

export function householdThumbnailPath(userId: string, portraitId: string) {
  return `thumbnails/${userId}/${portraitId}/household.webp`;
}

export async function createPhotoThumbnail(input: Buffer): Promise<Buffer> {
  return sharp(input, { limitInputPixels: 100_000_000 })
    .rotate()
    .resize({
      width: 720,
      height: 1080,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 76, effort: 4 })
    .toBuffer();
}
