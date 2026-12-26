-- Business rules the database enforces itself, whatever the application code does.
-- Applied as a normal migration by `npm run db:checks` (see README).

-- Ticket inventory can never go negative or be oversold
ALTER TABLE "TicketType" ADD CONSTRAINT "TicketType_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "TicketType" ADD CONSTRAINT "TicketType_price_not_negative" CHECK ("priceMinor" >= 0);
ALTER TABLE "TicketType" ADD CONSTRAINT "TicketType_sold_not_negative" CHECK ("sold" >= 0);
ALTER TABLE "TicketType" ADD CONSTRAINT "TicketType_reserved_not_negative" CHECK ("reserved" >= 0);
ALTER TABLE "TicketType" ADD CONSTRAINT "TicketType_no_overselling" CHECK ("sold" + "reserved" <= "quantity");
ALTER TABLE "TicketType" ADD CONSTRAINT "TicketType_sales_window_valid"
  CHECK ("salesOpenAt" IS NULL OR "salesCloseAt" IS NULL OR "salesCloseAt" > "salesOpenAt");

-- Events
ALTER TABLE "Event" ADD CONSTRAINT "Event_capacity_positive" CHECK ("capacity" > 0);
ALTER TABLE "Event" ADD CONSTRAINT "Event_doors_before_start" CHECK ("doorsAt" IS NULL OR "doorsAt" <= "startsAt");

-- Invitation links can never exceed their limit
ALTER TABLE "InviteLink" ADD CONSTRAINT "InviteLink_usage_valid"
  CHECK ("usedCount" >= 0 AND ("maxUses" IS NULL OR ("maxUses" > 0 AND "usedCount" <= "maxUses")));

-- Registrations
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_quantity_range" CHECK ("quantity" BETWEEN 1 AND 10);

-- A checked-in ticket always has a check-in time
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_checked_in_has_time" CHECK ("status" <> 'CHECKED_IN' OR "checkedInAt" IS NOT NULL);

-- Money
ALTER TABLE "Order" ADD CONSTRAINT "Order_amounts_valid"
  CHECK ("subtotalMinor" >= 0 AND "feeMinor" >= 0 AND "totalMinor" = "subtotalMinor" + "feeMinor");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_positive" CHECK ("amountMinor" > 0);

-- Sessions
ALTER TABLE "Session" ADD CONSTRAINT "Session_expiry_after_creation" CHECK ("expiresAt" > "createdAt");
