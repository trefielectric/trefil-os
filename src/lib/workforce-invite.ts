import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSupabaseConfiguration } from "@/lib/supabase/client";

type InviteError = Error & { context?: { json: () => Promise<unknown> } };

export async function invokeWorkforceInvite<T>(client: SupabaseClient, body: Record<string, unknown>) {
  const configuration = publicSupabaseConfiguration();
  if (!configuration.configured) {
    return { data: null as T | null, error: new Error(configuration.reason) as InviteError };
  }

  try {
    const { data: { session } } = await client.auth.getSession();
    const response = await fetch("/api/workforce-invite", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: configuration.publishableKey,
        Authorization: `Bearer ${session?.access_token ?? configuration.publishableKey}`,
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const result: unknown = await response.json().catch(() => ({ code: "invalid_response" }));
    if (!response.ok) {
      const error = new Error("No se pudo completar la operación de Equipo.") as InviteError;
      error.context = { json: async () => result };
      return { data: null as T | null, error };
    }
    return { data: result as T, error: null as InviteError | null };
  } catch {
    return { data: null as T | null, error: new Error("No se pudo conectar con Equipo. Intenta de nuevo.") as InviteError };
  }
}
