"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
  );
}

const home = <Icon><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></Icon>;
const events = <Icon><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18" /></Icon>;
const scan = <Icon><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16" /></Icon>;
const guests = <Icon><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M17 5a3.5 3.5 0 0 1 0 7M18 14.8c2 .6 3.2 2.2 3.5 5.2" /></Icon>;
const profile = <Icon><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></Icon>;

// Gate staff only see the scanner and their profile.
export default function TabBar({ scanOnly = false }: { scanOnly?: boolean }) {
  const path = usePathname();
  // focused flows have no tab bar
  if (path.startsWith("/dashboard/events/new") || path === "/dashboard/organizations") return null;

  const active = (href: string) =>
    href === "/dashboard" ? path === href : path === href || path.startsWith(href + "/");
  const tab = (href: string, label: string, icon: React.ReactNode) => (
    <Link key={href} href={href} className="tab" aria-current={active(href) ? "page" : undefined}>
      {icon}<span>{label}</span>
    </Link>
  );

  return (
    <nav className="tabbar" aria-label="Main">
      {!scanOnly && tab("/dashboard", "Home", home)}
      {!scanOnly && tab("/dashboard/events", "Events", events)}
      <Link href="/scanner" className="tab-scan" aria-label="Scan tickets">{scan}</Link>
      {!scanOnly && tab("/dashboard/guests", "Guests", guests)}
      {tab("/dashboard/profile", "Profile", profile)}
    </nav>
  );
}
