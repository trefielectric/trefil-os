import { ChatUploads } from "@/components/chat-intake";
import "../inventario-central/inventory.css";

export const metadata = {
  title: "Bandeja de cargas · Trefil OS",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <ChatUploads />;
}
