import type { Metadata } from "next";
import Scanner from "@/components/Scanner";

// A static shell: it contains no data. Everything personal is fetched after login and kept on the phone,
// which is what lets the installed app start even with no signal.
export const metadata: Metadata = { title: "Scanner" };

export default function ScannerPage() {
  return <Scanner />;
}
