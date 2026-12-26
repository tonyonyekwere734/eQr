import "dotenv/config";
import { db } from "../src/lib/db";

async function main() {
  try {
    await db.$connect();

    const result = await db.$queryRaw<
      Array<{ database: string; version: string }>
    >`
      SELECT
        current_database() AS database,
        version() AS version
    `;

    console.log("PostgreSQL connection successful.");
    console.log(result);
  } catch (error) {
    console.error("PostgreSQL connection failed.");
    console.error(error);
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main();