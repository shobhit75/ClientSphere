import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "ClientSphere CRM",
  description: "Enterprise CRM, sales pipeline and workflow automation.",
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
