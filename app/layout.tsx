import type {
  Metadata,
  Viewport,
} from "next";
import type { ReactNode } from "react";
import { Poppins } from "next/font/google";

import "./globals.css";

const poppins = Poppins({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700", "800"], variable: "--font-poppins", display: "swap" });

export const metadata: Metadata = {
  title: "KINGKONG MART - AUTO CHECK",
  description: "Hệ thống quản lý HSD và cảnh báo sản phẩm",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  minimumScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <html
      lang="vi"
      suppressHydrationWarning
      className={poppins.variable}
    >

      <body>{children}</body>
    </html>
  );
}
