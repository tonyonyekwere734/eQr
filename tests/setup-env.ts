import { config } from "dotenv";

// Runs before every test file. Points the app at the TEST database only.
config({ path: ".env.test" });
process.env.TICKET_SECRET ||= "test-only-ticket-secret-0123456789abcdef";

const url = process.env.TEST_DATABASE_URL;
if (url) {
  const dbName = new URL(url).pathname.replace("/", "");
  if (!/test/i.test(dbName)) {
    throw new Error(`Refusing to run: the database "${dbName}" must have "test" in its name, because tests wipe all data.`);
  }
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
}
