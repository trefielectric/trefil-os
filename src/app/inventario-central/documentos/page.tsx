import { DocumentInventory } from "@/components/chat-intake";
import "../inventory.css";

export const metadata = {
  title: "Inventarios documentales · Trefil OS",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <DocumentInventory />;
}
