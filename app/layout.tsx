import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Scott Coulter’s Run Journal",
  description:
    "A personal running dashboard for your training plan, activities and progress.",
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
