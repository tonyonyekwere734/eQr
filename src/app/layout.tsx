import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import PwaRegister from "@/components/PwaRegister";
import "./globals.css";

const inter = Inter({ subsets: ["latin"] });
const appName = process.env.NEXT_PUBLIC_APP_NAME || "Events";

export const metadata: Metadata = {
  title: appName,
  applicationName: appName,
  appleWebApp: { capable: true, title: appName, statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b0a10" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={inter.className}>
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
