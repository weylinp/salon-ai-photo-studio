import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Salon AI Photo Studio",
  description: "Seasonal dog grooming photo studio"
};

export const viewport: Viewport = {
  themeColor: "#0b1017",
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
