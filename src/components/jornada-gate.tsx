"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { getSupabaseClient, readWorkforcePreview } from "@/lib/supabase/client";
import { jornadaRpc } from "@/lib/jornada";
import { PayrollAccessProvider } from "@/lib/payroll/access";
import { Brand } from "./brand";
import { PublicShift, PublicPlant, TeamPage } from "./public-workspace";
import { JornadaPermissions, PublicWorkspace } from "@/lib/jornada-permissions";
import { JornadaPanel } from "./jornada-panel";
import { WorkforceApp } from "./workforce-app";

type Phase = "loading" | "login" | "plan" | "ready" | "error";
export function JornadaGate({ children }: { children: ReactNode }) {
  const path = usePathname().replace(/\/$/, "") || "/";
  if (path === "/oauth/consent") return children;

  return (
    <SessionGate key={path} path={path}>
      {children}
    </SessionGate>
  );
}
function SessionGate({
  children,
  path,
}: {
  path: string;
  children: ReactNode;
}) {
  const personal = path === "/usuario";
  const generalWorkspace = path === "/";
  const institutional = path === "/acceso";
  const privatePayroll = path === "/nomina";
  const beforePlan = ["/cargas", "/facturas", "/inventario-central/documentos"].includes(path);
  const [institutionalEntry, setInstitutionalEntry] = useState(false);
  const [activation, setActivation] = useState(false);
  const [publicEnabled, setPublicEnabled] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [unread, setUnread] = useState(0);
  const identity = useRef("");
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refresh = useCallback(async () => {
    const current = ++seq.current;
    const search = new URLSearchParams(location.search);
    const fragment = new URLSearchParams(location.hash.slice(1));
    const invitation = path === "/equipo" && fragment.has("activacion");
    if (invitation) setActivation(true);
    if (institutional && (
      search.get("ingresar") === "1" || search.get("equipo") === "1" ||
      search.get("recuperacion") === "1" || search.get("nomina") === "1" || search.has("code") || fragment.has("access_token")
    )) setInstitutionalEntry(true);

    const client = getSupabaseClient();
    try {
      const [enabled, auth] = await Promise.all([
        readWorkforcePreview(),
        client?.auth.getSession(),
      ]);
      if (current !== seq.current) return;
      setPublicEnabled(enabled);
      if (auth?.error) throw auth.error;
      const session = auth?.data.session;
      if (!session || invitation) {
        setActivation(invitation);
        setPhase("login");
        return;
      }
      if (path === "/equipo" && sessionStorage.getItem("trefil-os:workforce:activate") === session.user.id) {
        const verified = await client?.auth.getUser();
        if (current !== seq.current) return;
        if (verified?.data.user?.id === session.user.id) {
          setActivation(true);
          setPhase("login");
          return;
        }
      }
      setActivation(false);
      const entry = await jornadaRpc<{
        ready: boolean;
        capabilities: string[];
        unread: number;
      }>("access");
      if (current !== seq.current) return;
      setCapabilities(entry.capabilities);
      setUnread(entry.unread);
      setSubject(session.user.id);
      const canAdminister = entry.capabilities.some((permission) =>
        ["access_manage", "people_manage", "roles_manage"].includes(permission),
      );
      setPhase(entry.ready || canAdminister ? "ready" : "plan");
    } catch (reason) {
      if (current === seq.current) {
        if (!invitation) setActivation(false);
        setPhase("error");
        setMessage(
          reason instanceof Error
            ? reason.message
            : "No se pudo comprobar la jornada.",
        );
      }
    }
  }, [institutional, path]);
  useEffect(() => {
    const client = getSupabaseClient();
    const later = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refresh(), 0);
    };
    const subscription = client?.auth.onAuthStateChange((event, session) => {
      // Supabase may fall back to the configured Site URL when an older reset
      // email contains a now-disallowed preview URL. Preserve the recovery
      // session and move it into the dedicated password form.
      if (event === "PASSWORD_RECOVERY" && path !== "/acceso") {
        setTimeout(() => window.location.replace("/acceso/?recuperacion=1"), 0);
        return;
      }
      if (
        identity.current !== (session?.user.id ?? "") ||
        event === "SIGNED_OUT"
      ) {
        ++seq.current;
        identity.current = session?.user.id ?? "";
        if (!location.hash.includes("activacion=")) setPhase("loading");
      }
      later();
    }).data.subscription;
    const visible = () => {
      if (document.visibilityState === "visible") later();
    };
    const changed = (e: StorageEvent) => {
      if (e.key === "trefil:jornada:changed") {
        setPhase("loading");
        later();
      }
    };
    void refresh();
    const poll = setInterval(visible, 30000);
    window.addEventListener("storage", changed);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("jornada-updated", later);
    return () => {
      ++seq.current;
      subscription?.unsubscribe();
      if (timer.current) clearTimeout(timer.current);
      clearInterval(poll);
      window.removeEventListener("storage", changed);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("jornada-updated", later);
    };
  }, [refresh]);
  if (institutional && (institutionalEntry || publicEnabled === false || phase === "plan" || phase === "ready")) return children;
  if (activation) return <WorkforceApp entryOnly />;
  if (path === "/equipo" && (publicEnabled === false || phase === "plan" || phase === "ready")) return <TeamPage />;
  if (!privatePayroll && publicEnabled === true && phase !== "ready" && !(phase === "plan" && (personal || beforePlan || generalWorkspace))) {
    return (
      <PublicWorkspace.Provider value={true}>
        {institutional ? (
          <main className="jrn-shell">
            <header className="jrn-brand"><Brand href="/" /></header>
            <h1>Vista pública de Trefil OS</h1>
            <a className="button button-primary" href="/">Abrir Trefil OS</a>
          </main>
        ) : path === "/equipo" ? (
          <TeamPage guest />
        ) : personal ? (
          <PublicShift />
        ) : path === "/produccion" || path === "/control-administrativo" ? (
          <PublicPlant control={path === "/control-administrativo"} />
        ) : (
          children
        )}
      </PublicWorkspace.Provider>
    );
  }
  if (path === "/" && publicEnabled === false && phase !== "ready" && typeof window !== "undefined" && window.location.hash === "#equipo") {
    return <TeamPage />;
  }
  if (phase === "login") return <WorkforceApp entryOnly />;
  if (phase === "loading" || phase === "error")
    return (
      <main className="jrn-shell">
        <Brand />
        <h1>Mi jornada</h1>
        <p role="status">
          {phase === "loading" ? "Abriendo la plataforma…" : message}
        </p>
        {phase === "error" && (
          <>
            <button onClick={refresh}>Reintentar</button>{" "}
            {publicEnabled === false && (
              <button onClick={() => getSupabaseClient()?.auth.signOut({ scope: "local" })}>
                Cambiar de cuenta
              </button>
            )}
          </>
        )}
      </main>
    );
  if (phase === "plan" && beforePlan) return children;
  if (personal || (phase !== "ready" && !(generalWorkspace && phase === "plan")))
    return (
      <JornadaPanel key={subject} onChange={refresh} personal={personal} />
    );
  return (
    <JornadaPermissions.Provider key={subject} value={capabilities}>
      <a className="jrn-shortcut" href="/usuario/">
        <CalendarClock size={17} />
        Mi jornada{unread > 0 ? " · " + unread + " alertas" : ""}
      </a>
      <PayrollAccessProvider>{children}</PayrollAccessProvider>
    </JornadaPermissions.Provider>
  );
}
