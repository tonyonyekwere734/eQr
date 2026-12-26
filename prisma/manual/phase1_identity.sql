-- Phase 1 rules the database enforces itself. Append this to the migration Prisma generates for the Phase 1 schema
-- (see the steps in the hand-over message), before applying it.

-- Everyone has an email address or a phone number
ALTER TABLE "User" ADD CONSTRAINT "User_has_contact" CHECK ("email" IS NOT NULL OR "phone" IS NOT NULL);

-- Existing organizations: the earliest owner becomes the primary owner
UPDATE "Member" m SET "isPrimary" = true
FROM (
  SELECT DISTINCT ON ("organizationId") "id" FROM "Member" WHERE "role" = 'OWNER' ORDER BY "organizationId", "createdAt", "id"
) first_owner
WHERE m."id" = first_owner."id";

-- Exactly one primary owner per organization, and the primary owner is always an owner
CREATE UNIQUE INDEX "Member_one_primary_per_org" ON "Member" ("organizationId") WHERE "isPrimary";
ALTER TABLE "Member" ADD CONSTRAINT "Member_primary_is_owner" CHECK (NOT "isPrimary" OR "role" = 'OWNER');
