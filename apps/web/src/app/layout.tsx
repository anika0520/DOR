import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ToastProvider } from "@/components/dor/ui";

// Self-hosted (OFL) variable fonts: builds and Docker images never depend on reaching Google Fonts.
const body = localFont({ src: "./fonts/PlusJakartaSans-Variable.woff2", variable: "--font-body", weight: "200 800", display: "swap" });
const display = localFont({ src: "./fonts/Fraunces-Variable.woff2", variable: "--font-display-face", weight: "100 900", display: "swap" });

export const metadata: Metadata = {
  title: "DOR — A way to be there, even when you can't be there",
  description:
    "DOR is a privacy-first family presence platform that helps families stay connected and coordinate care when parents and children live in different cities.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#fbf7f1",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable} h-full`}>
      <body className="min-h-full font-sans">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
