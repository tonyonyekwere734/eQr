// Turns prisma/manual/integrity_checks.sql into a real, committed migration.
// Run once, right after the baseline migration (`npx prisma migrate dev --name init`).
import { mkdirSync, copyFileSync, readdirSync, existsSync } from "node:fs";

const dir = "prisma/migrations";
const folders = existsSync(dir) ? readdirSync(dir).filter((d) => /^\d{14}_/.test(d)) : [];
if (folders.length === 0) {
  console.error("No baseline migration yet. Run: npx prisma migrate dev --name init");
  process.exit(1);
}
if (folders.some((d) => d.endsWith("_integrity_checks"))) {
  console.log("The integrity checks migration already exists. Nothing to do.");
  process.exit(0);
}
const ts = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const target = `${dir}/${ts}_integrity_checks`;
mkdirSync(target);
copyFileSync("prisma/manual/integrity_checks.sql", `${target}/migration.sql`);
console.log(`Created ${target}\nNow run: npx prisma migrate dev`);
