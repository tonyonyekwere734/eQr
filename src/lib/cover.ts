// Event cover photos: what we accept and where they may come from.
export type ImageType = "image/jpeg" | "image/png" | "image/webp";

// Decide the type from the file's own first bytes, not from the name or the browser's claim
export function sniffImageType(b: Uint8Array): ImageType | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

// A cover can only point at our own image storage, never at an arbitrary address
export function isAllowedCoverUrl(url: string) {
  if (/^\/uploads\/covers\/[A-Za-z0-9._-]+$/.test(url)) return true; // local development only
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}
