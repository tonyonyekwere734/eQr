import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { TICKET_CATALOGUE, slugify } from "../src/lib/ticketCatalogue";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not configured.");
}

const adapter = new PrismaPg({ connectionString });
const db = new PrismaClient({ adapter });

async function main() {
  console.log("Seeding event categories...");

  await db.eventCategory.upsert({
    where: { slug: "concert" },
    update: { name: "Concert", active: true },
    create: { slug: "concert", name: "Concert" },
  });

  console.log("Seeding standard ticket catalogue...");

  for (const [index, ticket] of TICKET_CATALOGUE.entries()) {
    const slug = slugify(ticket.name);

    await db.ticketCategory.upsert({
      where: { slug },
      update: {
        name: ticket.name,
        description: ticket.description,
        group: ticket.group,
        sortOrder: index,
        active: true,
      },
      create: {
        slug,
        name: ticket.name,
        description: ticket.description,
        group: ticket.group,
        sortOrder: index,
        active: true,
        status: "APPROVED",
      },
    });
  }

  console.log(`Created or updated ${TICKET_CATALOGUE.length} ticket categories.`);
  console.log("Database seeding completed.");
}

main()
  .catch((error) => {
    console.error("Database seeding failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
