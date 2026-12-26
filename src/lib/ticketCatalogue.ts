// The platform's standard ticket types. Organizers choose from this list; new types are suggested and added after review.
export const GROUP_ORDER = ["Admission", "Premium", "Passes", "Guests and access", "Online", "Add-ons", "Donations", "Your suggestions"] as const;
export type CatalogueGroup = (typeof GROUP_ORDER)[number];

export const TICKET_CATALOGUE: { name: string; group: CatalogueGroup; description: string }[] = [
  { name: "Regular", group: "Admission", description: "Standard entry" },
  { name: "General Admission", group: "Admission", description: "Open entry, no reserved seat" },
  { name: "Early Bird", group: "Admission", description: "Discounted entry for the first buyers" },
  { name: "Advance", group: "Admission", description: "Entry bought ahead of the event" },
  { name: "At the Door", group: "Admission", description: "Entry bought at the gate on the day" },
  { name: "Student", group: "Admission", description: "Reduced price for students with ID" },
  { name: "Child", group: "Admission", description: "Reduced price for children" },
  { name: "Senior", group: "Admission", description: "Reduced price for seniors" },
  { name: "Family", group: "Admission", description: "Entry for a family group" },
  { name: "Group", group: "Admission", description: "Entry for a group booking" },
  { name: "Couple", group: "Admission", description: "Entry for two people" },
  { name: "Member", group: "Admission", description: "For members or subscribers" },

  { name: "Premium", group: "Premium", description: "Better position or extra comfort" },
  { name: "VIP", group: "Premium", description: "Priority entry and a better experience" },
  { name: "VVIP", group: "Premium", description: "Top tier with the best access" },
  { name: "Front Row", group: "Premium", description: "Closest to the stage" },
  { name: "Lounge Access", group: "Premium", description: "Entry to a lounge or hospitality area" },
  { name: "Backstage Pass", group: "Premium", description: "Access behind the scenes" },
  { name: "Meet and Greet", group: "Premium", description: "Time with the artist or speaker" },
  { name: "Table", group: "Premium", description: "A reserved table for a group" },
  { name: "VIP Table", group: "Premium", description: "A premium reserved table with service" },

  { name: "Day Pass", group: "Passes", description: "Entry for one day" },
  { name: "Weekend Pass", group: "Passes", description: "Entry for the whole weekend" },
  { name: "Multi-day Pass", group: "Passes", description: "Entry for several days" },
  { name: "Season Pass", group: "Passes", description: "Entry for a full season or series" },
  { name: "Workshop Seat", group: "Passes", description: "A seat in a workshop or class" },

  { name: "Complimentary", group: "Guests and access", description: "Free entry given by the organizer" },
  { name: "Guest List", group: "Guests and access", description: "Named guests of the organizer" },
  { name: "Press and Media", group: "Guests and access", description: "For journalists and media crews" },
  { name: "Sponsor", group: "Guests and access", description: "For sponsors and partners" },
  { name: "Artist Guest", group: "Guests and access", description: "Guests of the performers" },
  { name: "Staff and Crew", group: "Guests and access", description: "For event staff and crew" },
  { name: "Vendor", group: "Guests and access", description: "For vendors and exhibitors" },

  { name: "Virtual Access", group: "Online", description: "Join online" },
  { name: "Livestream", group: "Online", description: "Watch the live stream" },

  { name: "Parking", group: "Add-ons", description: "A parking space" },
  { name: "Camping", group: "Add-ons", description: "A camping spot" },

  { name: "Donation", group: "Donations", description: "A contribution to a cause" },
  { name: "Sponsor a Seat", group: "Donations", description: "Pay for someone else to attend" },
];

export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

// "V.I.P", "vip" and "Vip " are the same ticket type
export const fingerprint = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");

const NAME_RULE = /^[\p{L}\p{N}][\p{L}\p{N} &'/+().-]{1,39}$/u;

export function normalizeCategoryName(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2) return { ok: false, error: "The name is too short." };
  if (name.length > 40) return { ok: false, error: "Keep the name under 40 characters." };
  if (!NAME_RULE.test(name)) return { ok: false, error: "Use letters, numbers and simple punctuation only." };
  if (fingerprint(name).length < 2) return { ok: false, error: "The name needs letters or numbers." };
  return { ok: true, name };
}
