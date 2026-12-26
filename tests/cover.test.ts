import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { isAllowedCoverUrl, sniffImageType } from "@/lib/cover";

describe("cover photo files", () => {
  it("recognises images by their own bytes, not their name", () => {
    assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])), "image/jpeg");
    assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])), "image/png");
    const webp = new Uint8Array(16); webp.set([0x52, 0x49, 0x46, 0x46], 0); webp.set([0x57, 0x45, 0x42, 0x50], 8);
    assert.equal(sniffImageType(webp), "image/webp");
    assert.equal(sniffImageType(new TextEncoder().encode("<html><script>alert(1)</script>")), null);
    assert.equal(sniffImageType(new TextEncoder().encode("GIF89a....")), null);
    assert.equal(sniffImageType(new Uint8Array([])), null);
  });
});

describe("where a cover photo may live", () => {
  it("accepts only our own image storage", () => {
    assert.equal(isAllowedCoverUrl("https://abc123.public.blob.vercel-storage.com/covers/1.jpg"), true);
    assert.equal(isAllowedCoverUrl("/uploads/covers/1700000000-abcdef.jpg"), true);
  });

  it("refuses everything else", () => {
    assert.equal(isAllowedCoverUrl("http://abc123.public.blob.vercel-storage.com/covers/1.jpg"), false);
    assert.equal(isAllowedCoverUrl("https://evil.example.com/a.jpg"), false);
    assert.equal(isAllowedCoverUrl("https://abc.public.blob.vercel-storage.com.evil.com/a.jpg"), false);
    assert.equal(isAllowedCoverUrl("/uploads/../etc/passwd"), false);
    assert.equal(isAllowedCoverUrl("/uploads/covers/../../x.jpg"), false);
    assert.equal(isAllowedCoverUrl("javascript:alert(1)"), false);
    assert.equal(isAllowedCoverUrl(""), false);
  });
});
