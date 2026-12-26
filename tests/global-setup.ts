import { execSync } from "node:child_process";
import { config } from "dotenv";

// Runs once: brings the test database up to date with the committed migrations.
export default function setup() {
  config({ path: ".env.test" });
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.warn("TEST_DATABASE_URL is not set (see .env.test.example). Database tests will fail; the scanner engine tests still run.");
    return;
  }
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url } });
}
