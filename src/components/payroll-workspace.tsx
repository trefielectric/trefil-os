"use client";
import { useState, useEffect, useContext } from "react";
import { usePayrollAccess } from "@/lib/payroll/access";
import { JornadaPermissions } from "@/lib/jornada-permissions";
import { jornadaRpc, type Jornada } from "@/lib/jornada";
import { getSupabaseClient } from "@/lib/supabase/client";
import { PayrollModule } from "./payroll-module";
import { Panel, Summary } from "./payroll-ui";
import { formatDate } from "@/lib/payroll/ui-types";

const rights = {
  read: "Consultar nóminas y salarios del equipo",
  sensitive: "Consultar expedientes y datos privados",
  manage: "Gestionar fichas, salarios y ajustes",
  attendance: "Registrar asistencia y novedades",
  decide: "Decidir novedades",
  calculate: "Calcular períodos",
  approve: "Aprobar salarios y liquidaciones",
  rules: "Configurar reglas laborales",
};
export function PayrollGrants({
  person,
  name,
}: {
  person: string;
  name: string;
}) {
  const [list, set] = useState<string[]>(),
    [status, message] = useState(""),
    [busy, wait] = useState(false);
  const client = getSupabaseClient();
  useEffect(() => {
    if (!client) return;
    let active = true;
    void client
      .rpc("trefil_payroll_rights", { p_person: person, p_codes: null })
      .then(({ data, error }) => {
        if (active && !error && Array.isArray(data)) set(data);
      });
    return () => {
      active = false;
    };
  }, [person, client]);
  if (!list || !client) return null;
  return (
    <Panel
      title="Permisos de Nómina"
      detail="La vista personal está disponible con Mi jornada. La gestión de nóminas permite consultar salarios de todo el equipo."
    >
      <details>
        <summary>Revisar permisos de {name}</summary>
        {Object.entries(rights).map(([k, label]) => (
          <p key={k}>
            <label>
              <input
                type="checkbox"
                checked={list.includes(k)}
                disabled={busy}
                onChange={(e) => {
                  message("");
                  set(
                    e.target.checked
                      ? [...list, k]
                      : list.filter((x) => x !== k),
                  );
                }}
              />{" "}
              {label}
            </label>
          </p>
        ))}
        <button
          disabled={busy}
          className="button button-primary"
          onClick={async () => {
            if (list.length && !list.includes("read"))
              return message(
                "Selecciona también Consultar nóminas y salarios.",
              );
            if (
              !confirm("¿Guardar estos permisos de Nómina para " + name + "?")
            )
              return;
            wait(true);
            const { error } = await client.rpc("trefil_payroll_rights", {
              p_person: person,
              p_codes: list,
            });
            wait(false);
            message(
              error?.message ??
                "Permisos guardados. Actualiza la sesión del colaborador.",
            );
          }}
        >
          Guardar permisos de Nómina
        </button>
        <p role="status">{status}</p>
      </details>
    </Panel>
  );
}
export function PayrollWorkspace() {
  const access = usePayrollAccess();
  const [info, set] = useState<Jornada>(),
    [error, fail] = useState(false);
  const caps = useContext(JornadaPermissions);
  useEffect(() => {
    void jornadaRpc<Jornada>("snapshot")
      .then(set)
      .catch(() => fail(true));
  }, []);
  const clock = (v?: string | null) =>
    v
      ? new Date(v).toLocaleTimeString("es-CO", {
          timeZone: "America/Bogota",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "Sin registro";
  return (
    <div
      className="hub"
      style={{ minHeight: 0, maxWidth: "100%", padding: "0 18px" }}
    >
      {access.status === "ready" &&
      access.permissions.includes("payroll.read") ? (
        <PayrollModule
          client={access.client}
          organizationId={access.organizationId}
        />
      ) : access.status === "unavailable" ? (
        <Panel title="Nómina" detail="No se pudo cargar la sesión de Nómina.">
          <button className="button button-secondary" onClick={()=>window.location.reload()}>Reintentar</button>
        </Panel>
      ) : access.status === "checking" ? (
        <p>Cargando Nómina…</p>
      ) : (
        <Panel
          title="Nómina · Mi jornada"
          detail={
            info
              ? info.name + " · " + formatDate(info.today)
              : error
                ? "No pudimos cargar la jornada."
                : "Consultando jornada…"
          }
          actions={
            <a className="button button-secondary" href="/usuario/">
              Abrir Mi jornada
            </a>
          }
        >
          {info && (
            <Summary
              items={[
                {
                  label: "Ingreso registrado",
                  value: clock(info.shift?.arrived_at),
                },
                {
                  label: "Inicio previsto",
                  value: info.schedule?.starts?.slice(0, 5) || "Sin horario",
                },
                {
                  label: "Salida prevista",
                  value: info.schedule?.ends?.slice(0, 5) || "Sin horario",
                },
              ]}
            />
          )}
          <p>
            La planilla del equipo, las liquidaciones y los comprobantes
            requieren permisos de Nómina.
          </p>
          {caps.includes("roles_manage") && (
            <a className="button button-primary" href="/equipo/">
              Equipo · Asignar permisos de Nómina
            </a>
          )}
        </Panel>
      )}
    </div>
  );
}
