import { NextResponse } from "next/server";
import { z } from "zod";
import { getContext } from "@/lib/auth";
import { db } from "@/lib/db";

const schema = z.object({
  eventId: z.string().min(1),
  kind: z.enum(["hash", "code"]),
  value: z.string().trim().min(1).max(100),
});

export async function POST(req: Request) {
  const ctx = await getContext();

  if (!ctx) {
    return NextResponse.json(
      { error: "Please log in again." },
      { status: 401 },
    );
  }

  const parsed = schema.safeParse(
    await req.json().catch(() => null),
  );

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid ticket review request." },
      { status: 400 },
    );
  }

  const { eventId, kind, value } = parsed.data;

  const event = await db.event.findFirst({
    where: {
      id: eventId,
      organizationId: ctx.organizationId,
    },
    select: {
      id: true,
      name: true,
    },
  });

  if (!event) {
    return NextResponse.json(
      { error: "Event not found." },
      { status: 404 },
    );
  }

  const ticket = await db.ticket.findFirst({
    where: {
      event: {
        organizationId: ctx.organizationId,
      },
      ...(kind === "hash"
        ? { admissionHash: value.toLowerCase() }
        : { displayCode: value.toUpperCase() }),
    },
    include: {
      ticketType: true,
      registration: {
        include: {
          attendee: true,
        },
      },
      event: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  if (!ticket || ticket.status === "VOID") {
    return NextResponse.json({
      result: "INVALID",
      eventName: event.name,
    });
  }

  if (ticket.eventId !== eventId) {
    return NextResponse.json({
      result: "WRONG_EVENT",
      name: ticket.registration.attendee.name,
      type: ticket.ticketType.name,
      code: ticket.displayCode,
      eventName: ticket.event.name,
    });
  }

  if (ticket.status === "CHECKED_IN") {
    return NextResponse.json({
      result: "DUPLICATE",
      name: ticket.registration.attendee.name,
      type: ticket.ticketType.name,
      code: ticket.displayCode,
      eventName: event.name,
      checkedInAt: ticket.checkedInAt?.toISOString(),
    });
  }

  return NextResponse.json({
    result: "VALID",
    name: ticket.registration.attendee.name,
    type: ticket.ticketType.name,
    code: ticket.displayCode,
    eventName: event.name,
  });
}
