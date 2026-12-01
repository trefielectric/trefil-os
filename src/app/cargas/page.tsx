import { ChatUploads } from "@/components/chat-intake";
import "../inventario-central/inventory.css";

export const metadata = {
  title: "Cargas de ChatGPT · Trefil OS",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <ChatUploads />;
}
