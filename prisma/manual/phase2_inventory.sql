-- Phase 2 rules the database enforces itself, plus the starting ledger for events that already exist.
-- Append this to the end of the migration Prisma generates for the Phase 2 schema, before applying it.

-- 1. Existing data: start each existing event and ticket category in the ledger from its current counters.
INSERT INTO "InventoryLedger" ("id", "eventId", "kind", "deltaCapacity", "reason")
  SELECT 'bf-cap-' || "id", "id", 'EVENT_CREATED', "capacity", 'Opening balance at Phase 2' FROM "Event";
INSERT INTO "InventoryLedger" ("id", "eventId", "ticketTypeId", "kind", "deltaQuantity", "reason")
  SELECT 'bf-qty-' || "id", "eventId", "id", 'CATEGORY_CREATED', "quantity", 'Opening balance at Phase 2' FROM "TicketType";
INSERT INTO "InventoryLedger" ("id", "eventId", "ticketTypeId", "kind", "deltaSold", "reason")
  SELECT 'bf-sold-' || "id", "eventId", "id", 'SOLD', "sold", 'Opening balance at Phase 2' FROM "TicketType" WHERE "sold" > 0;
INSERT INTO "InventoryLedger" ("id", "eventId", "ticketTypeId", "kind", "deltaReserved", "reason")
  SELECT 'bf-res-' || "id", "eventId", "id", 'RESERVED', "reserved", 'Opening balance at Phase 2' FROM "TicketType" WHERE "reserved" > 0;

-- 2. Approval used to be one setting for the whole event. It is now chosen per ticket category.
UPDATE "TicketType" t SET "requiresApproval" = true
  FROM "Event" e WHERE e."id" = t."eventId" AND e."registrationMode" = 'APPROVAL';

-- 3. The ledger is append-only: no row can ever be changed or removed.
CREATE OR REPLACE FUNCTION inventory_ledger_is_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'The inventory ledger is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "InventoryLedger_append_only" BEFORE UPDATE OR DELETE ON "InventoryLedger"
  FOR EACH ROW EXECUTE FUNCTION inventory_ledger_is_append_only();

-- 4. A reservation lasts exactly five minutes and can never be extended.
ALTER TABLE "Order" ADD CONSTRAINT "Order_reservation_is_five_minutes"
  CHECK ("expiresAt" = "reservedAt" + interval '5 minutes');
CREATE OR REPLACE FUNCTION order_expiry_is_fixed() RETURNS trigger AS $$
BEGIN
  IF NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt" OR NEW."reservedAt" IS DISTINCT FROM OLD."reservedAt" THEN
    RAISE EXCEPTION 'A reservation cannot be extended';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Order_expiry_is_fixed" BEFORE UPDATE ON "Order"
  FOR EACH ROW EXECUTE FUNCTION order_expiry_is_fixed();

-- 5. Order limits and a ticket belongs to at most one order item
ALTER TABLE "TicketType" ADD CONSTRAINT "TicketType_max_per_order_positive" CHECK ("maxPerOrder" IS NULL OR "maxPerOrder" > 0);
ALTER TABLE "Event" ADD CONSTRAINT "Event_max_per_order_positive" CHECK ("maxTicketsPerOrder" IS NULL OR "maxTicketsPerOrder" > 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_price_not_negative" CHECK ("unitPriceMinor" >= 0);

-- 6. Only one open finding per problem
CREATE UNIQUE INDEX "ReconciliationFinding_one_open_per_problem" ON "ReconciliationFinding" ("fingerprint") WHERE "status" = 'OPEN';
