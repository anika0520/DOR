import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "DOR — दूरियों के पार, अपनों से जुड़ी एक डोर",
  description: "DOR is a family-presence and elder-care platform connecting distant children with aging parents through intelligent presence, proactive medication workflows, and emergency safety.",
  keywords: ["DOR", "Elder Care", "Family Health", "Medication Tracking", "Emergency SOS", "Remote Family"],
  authors: [{ name: "DOR Team" }],
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col font-sans bg-[#FDFBF7] text-[#2D2D2D]">{children}</body>
    </html>
  );
}
