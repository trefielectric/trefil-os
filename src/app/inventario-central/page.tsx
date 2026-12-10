import type { Metadata } from "next";
import { InventoryCatalog } from "@/components/inventory-catalog";
import "./inventory.css";

export const metadata: Metadata = {
  title: "Inventario central · Trefil OS",
  robots: { index: false, follow: false },
};

export default function InventoryPage() {
  return <InventoryCatalog />;
}
