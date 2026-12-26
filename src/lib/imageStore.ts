import { randomBytes } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import type { ImageType } from "@/lib/cover";

const EXT: Record<ImageType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// Production: Vercel Blob (set BLOB_READ_WRITE_TOKEN). Local development without a token: saved under public/uploads.
export async function saveImage(bytes: Uint8Array, type: ImageType): Promise<string> {
  const file = `${Date.now()}-${randomBytes(6).toString("hex")}.${EXT[type]}`;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const { put } = await import("@vercel/blob");
    const blob = await put(`covers/${file}`, Buffer.from(bytes), { access: "public", contentType: type, addRandomSuffix: false });
    return blob.url;
  }
  if (process.env.NODE_ENV !== "production") {
    const dir = path.join(process.cwd(), "public", "uploads", "covers");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, file), bytes);
    return `/uploads/covers/${file}`;
  }
  throw new Error("STORAGE_NOT_CONFIGURED");
}
