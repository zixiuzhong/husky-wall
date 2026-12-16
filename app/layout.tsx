import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};

const title = "Husky Wall · NEU Campus Wall";
const description = "A shared campus wall for the Northeastern University community. Post notes, drawings and PDFs, or leave a comment on someone’s work.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "Husky Wall", title, description },
  icons: { icon: "/favicon.svg" },
};

// Set the print treatment before the first paint, including inside comparison frames.
const selectDesign = `const q=new URLSearchParams(location.search),d=q.get("design"),root=document.documentElement;
const study=q.get("study")==="1"||q.get("type-study")==="1"||q.get("review")==="material";
root.dataset.inkType=["editorial","mono"].includes(q.get("inkType"))?q.get("inkType"):"round";
root.dataset.inkRatio=q.get("inkRatio")==="lower"?"lower":"equal";
root.dataset.lettering=q.get("lettering")==="journal"?"journal":"poster";
root.dataset.design=["sketch","plan","ink","press"].includes(d)?d:"ink";
root.dataset.editorUi=!study&&["ink","press"].includes(root.dataset.design)?"full":"classic";`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: selectDesign }} /></head>
      <body>{children}</body>
    </html>
  );
}
