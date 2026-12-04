import { InvoiceHistory } from "@/components/invoice-history";
export const metadata = {
  title: "Facturas de venta · Trefil OS",
  robots: { index: false, follow: false },
};
export default function Page() {
  return (
    <main
      style={{
        maxWidth: 1250,
        margin: "0 auto",
        padding: "clamp(16px,4vw,48px)",
      }}
    >
      <a href="/#ventas">← Volver a Ventas</a>
      <h1>Facturas de venta</h1>
      <InvoiceHistory />
    </main>
  );
}
