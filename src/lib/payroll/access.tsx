"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  readAuthContext,
  type InstitutionalMembership,
} from "@/lib/supabase/auth";
import { getSupabaseClient } from "@/lib/supabase/client";

type PayrollAccess =
  | {
      status:
        "inactive" | "checking" | "mfa_required" | "denied" | "unavailable";
    }
  | {
      status: "ready";
      client: SupabaseClient;
      organizationId: string;
      locations: InstitutionalMembership["locations"];
      permissions: readonly string[];
    };

const PayrollAccessContext = createContext<PayrollAccess>({
  status: "inactive",
});

export function usePayrollAccess() {
  return useContext(PayrollAccessContext);
}

export function PayrollAccessProvider({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<PayrollAccess>({ status: "checking" });

  useEffect(() => {
    const configuredClient = getSupabaseClient();
    if (!configuredClient) {
      setAccess({ status: "unavailable" });
      return;
    }
    const client = configuredClient;

    let request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function refresh() {
      const current = ++request;
      try {
        {
          const { data, error } = await client.rpc("trefil_payroll_session");
          if (current !== request) return;
          if (error) { setAccess({status:"unavailable"}); return; }
          if (data?.organization && Array.isArray(data.permissions)) {
            setAccess({
              status: "ready",
              client,
              organizationId: data.organization,
              locations: [],
              permissions: data.permissions,
            });
            return;
          }
        }
        const identity = await readAuthContext(client);
        if (current !== request) return;
        if (identity?.readiness === "mfa_required") {
          setAccess({ status: "mfa_required" });
          return;
        }
        if (identity?.readiness === "membership_unavailable") {
          setAccess({ status: "unavailable" });
          return;
        }
        const membership = identity?.memberships.find(
          (member) => member.locations.length,
        );
        if (!membership) {
          setAccess({ status: "denied" });
          return;
        }
        const result = await client.rpc("payroll_access", {
          p_organization_id: membership.organizationId,
        });
        if (current !== request) return;
        if (result.error || !Array.isArray(result.data)) {
          setAccess({ status: "unavailable" });
          return;
        }
        setAccess({
          status: "ready",
          client,
          organizationId: membership.organizationId,
          locations: membership.locations,
          permissions: result.data.filter(
            (permission): permission is string =>
              typeof permission === "string",
          ),
        });
      } catch {
        if (current === request) setAccess({ status: "unavailable" });
      }
    }

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        ++request;
        setAccess({ status: "denied" });
      }
      // Supabase Auth holds a lock during the callback.
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refresh();
      }, 0);
    });
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", refreshWhenVisible);
    void refresh();
    const poll = setInterval(refreshWhenVisible, 60_000);
    return () => {
      ++request;
      clearTimeout(timer);
      clearInterval(poll);
      subscription.unsubscribe();
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

  return (
    <PayrollAccessContext.Provider value={access}>
      {children}
    </PayrollAccessContext.Provider>
  );
}
