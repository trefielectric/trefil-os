"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { Building2, Factory, BriefcaseBusiness, ArrowRight, CalendarClock } from "lucide-react";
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
  const [selectedTeam,setSelectedTeam]=useState("");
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
      if(event==="SIGNED_OUT") setSelectedTeam("");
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
  if (generalWorkspace && !selectedTeam) return <TeamEntry selected="" choose={setSelectedTeam}/>;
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
  if(personal && (phase==="login" || phase==="loading")) return <TeamEntry selected="Equipo de planta" loading={phase==="loading"} choose={()=>window.location.assign('/')}/>;
  if(generalWorkspace && phase==="loading") return <TeamEntry selected={selectedTeam} loading choose={setSelectedTeam}/>;
  if (phase === "login") return generalWorkspace ? <TeamEntry selected={selectedTeam} choose={setSelectedTeam}/> : <WorkforceApp entryOnly />;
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

function TeamEntry({selected,choose,loading=false}:{loading?:boolean;selected:string;choose:(team:string)=>void}){
 const teams=[{title:'Equipo administrativo',detail:'Finanzas y gestión',icon:Building2},{title:'Equipo de planta',detail:'Registro individual',icon:Factory},{title:'Vendedores',detail:'Panel comercial',icon:BriefcaseBusiness}];
 function enter(i:number){
   if(i===1){window.location.assign('/usuario/');return}
   window.history.replaceState(null,'',i===2?'#ventas/externos':'#overview');
   choose(teams[i].title);
 }

 return <div className="te-access">
 <style>{`
.te-access{min-height:100dvh;background:#222329;color:#c5d6e9;font-size:15px}
.te-access header{display:flex;justify-content:space-between;align-items:center;padding:14px 4%;background:#1f2024;border-bottom:1px solid #353b44;color:#a8bcd2;font-size:13px}
.te-access header b{display:flex;align-items:center;gap:12px;font-size:20px}
.te-access .coil,.te-access .wordmark{display:block;background:white url(/brand/trefielectric-logo.jpg) no-repeat;flex:none}
.te-access .coil{width:44px;height:44px;background-size:65px;background-position:center -2px;border-radius:10px}
.te-access .wordmark{width:182px;height:48px;background-size:203px;background-position:center -151px}
.te-access .lockup{background:white;display:flex;align-items:center;justify-content:center;border-radius:13px;padding:9px;width:min(278px,100%);gap:2px}
.te-access .lockup .coil{width:69px;height:69px;background-size:110px;background-position:center -6px}
.te-access .portal{display:grid;grid-template-columns:4fr 5fr;margin:clamp(30px,9vh,114px) auto;width:min(900px,94%);border:1px solid #394553;border-radius:19px;overflow:hidden;box-shadow:0 18px 48px #10172033}
.te-access .intro{background:linear-gradient(145deg,#1a395f,#1e3046);padding:46px 36px;position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:center;align-items:flex-start}
.te-access .intro:after{content:'';position:absolute;border:1px solid #8bcbf029;border-radius:50%;height:350px;width:350px;right:-195px;bottom:-230px;box-shadow:0 0 0 18px #91cfff0a,0 0 0 38px #91cfff08,0 0 0 60px #91cfff06}
.te-access small{display:block;letter-spacing:1.8px;text-transform:uppercase;font-size:11px;font-weight:700;color:#a9cee3}
.te-access .intro small{margin:42px 0 4px}
.te-access h1{font-size:45px;margin:0;color:#f0f5fb;letter-spacing:-2px}
.te-access p{max-width:260px;color:#b8cade;margin:10px 0;line-height:1.6}
.te-access .chooser{padding:39px;background:#1e2024}
.te-access h2{margin:8px 0 22px;font-size:26px;letter-spacing:-.8px;color:inherit}
.te-access button{cursor:pointer;width:100%;display:flex;align-items:center;gap:16px;margin-top:11px;background:#252931;color:inherit;border:1px solid #3b4552;padding:16px;font:inherit;font-weight:650;font-size:16px;border-radius:12px;text-align:left}
.te-access button:hover,.te-access button:focus-visible{background:#203c50;border-color:#6bb8cf}
.te-access button svg{flex:none;color:#94d7ef}
.te-access button svg:first-child{box-sizing:border-box;width:42px;height:42px;background:#263c45;border-radius:10px;padding:10px}
.te-access button svg:last-child{margin-left:auto}
.te-access button span span{display:block;margin-top:5px;font-size:13px;font-weight:400;color:#a9bbcf}
.te-access .portal{min-height:466px}
.te-access .chooser{display:flex;flex-direction:column;justify-content:center;min-width:0}
.te-access .te-login{color-scheme:dark}
.te-access .te-login .workforce-access{display:contents}
.te-access .te-login .workforce-access-brand,.te-access .te-login .workforce-auth-card>a[href="/"],.te-access .te-login .workforce-auth-card>h2+p:has(+form input[autocomplete=current-password]){display:none}
.te-access .te-login .workforce-auth-card{background:transparent;border:none;box-shadow:none;display:block;width:100%;min-width:0;padding:0;margin:0;color:#c5d6e9}
.te-access .te-login .workforce-auth-card h2{font-size:26px;color:#c5d6e9;margin:8px 0 18px}
.te-access .te-login .workforce-form{display:grid;grid-template-columns:1fr;gap:14px;margin:0}
.te-access .te-login .workforce-form label,.te-access .te-login .workforce-form label span{font-size:13px;color:#c5d6e9;font-weight:600}
.te-access .te-login .workforce-form input{font-size:16px;background:#252931;border:1px solid #4c5d6a;border-radius:9px;height:44px;padding:10px 12px;width:100%;color:#d3e7f6}
.te-access .te-login input:focus{outline:2px solid #91d5ed}
.te-access .te-login button[type=submit]{background:#b4f1fd;color:#182c37;justify-content:center;margin:0;padding:12px;gap:8px;font-size:14px;border:none}
.te-access .te-login button[type=submit] svg{width:16px;height:16px;padding:0;background:none;color:inherit;margin:0}
.te-access .te-login .workforce-auth-card p{font-size:13px;max-width:none;color:#a8bcd2;margin:13px 0}
.te-access .te-login .workforce-auth-card p[role=alert]{color:#ffbba6;background:#402e2a}
.te-access .te-login .te-back{color:#a5c8df;background:transparent;font-size:13px;border:0;padding:6px 0;width:auto}
@media(max-width:850px){.te-access .portal{min-height:0}.te-access .chooser{min-height:380px}}
@media(max-width:850px){.te-access .portal{grid-template-columns:1fr;margin:24px auto;max-width:550px}.te-access .intro{align-items:center;padding:20px 12px}.te-access .intro h1,.te-access .intro small,.te-access .intro p{display:none}.te-access .chooser{padding:22px 15px}.te-access button{font-size:15px;padding:12px;gap:10px}.te-access header{font-size:11px}.te-access header b{font-size:17px}}
 `}</style>
 <header><b><span className="coil"/> Trefil OS</b>Acceso institucional</header>
 <div className="portal"><div className="intro"><div className="lockup" role="img" aria-label="TrefiElectric +15 años"><span className="coil"/><span className="wordmark"/></div><small>Gestión empresarial</small><h1>Trefil OS<span style={{color:'#fee32a'}}>.</span></h1><p>Un solo lugar para la administración, la planta y las ventas.</p></div>
 <div className="chooser">{selected?<div className="te-login"><small>{selected}</small>{loading?<p role="status">Comprobando sesión…</p>:<WorkforceApp entryOnly/>}<button type="button" className="te-back" onClick={()=>{if(window.location.pathname==='/')window.history.replaceState(null,'','/');choose('')}}>← Cambiar equipo</button></div>:<><small>Inicio de sesión</small><h2>Selecciona tu equipo</h2>{teams.map(({title,detail,icon:Icon},i)=><button type="button" key={title} onClick={()=>enter(i)}><Icon/><span>{title}<span>{detail}</span></span><ArrowRight size={20}/></button>)}</>}</div></div></div>
}
