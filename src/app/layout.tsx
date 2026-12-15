import type { Metadata, Viewport } from "next";

import "@/app/globals.css";
import "@/app/modal-scroll.css";
import "@/app/operational-text.css";

export const metadata: Metadata = {
  title: "IntegraQ",
  description: "Sistema integrado de gestión de calidad",
  applicationName: "IntegraQ",
  icons: {
    icon: "/brand/integraq-logo.png",
    apple: "/brand/integraq-logo.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#071425",
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
