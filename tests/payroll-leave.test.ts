import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
test("Permisos, cruce parcial, horas extra y descuento diferido", async () => {
  const db = new PGlite();
  try {
    const org = crypto.randomUUID(),
      actor = crypto.randomUUID(),
      id = crypto.randomUUID();
    await db.exec(`create role anon;create role authenticated;create schema private;create schema auth;create table private.payroll_periods(organization_id uuid,approved_at timestamptz,starts_on date,ends_on date);
create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
create table public.organizations(id uuid primary key);insert into public.organizations values('${org}');
create table public.profiles(id uuid primary key);insert into public.profiles values('${actor}');
create table permissions(code text primary key,description text);create table roles(code text primary key);insert into roles values('owner');
create table role_permissions(role_code text,permission_code text);
create table organization_members(organization_id uuid,user_id uuid,role_code text,active boolean,all_locations boolean);
insert into organization_members values('${org}','${actor}','owner',true,true);
create function private.has_access(uuid,text,text) returns boolean language sql as $$ select true $$;`);
    for (const file of [
      "20261204193221_payroll_inputs",
      "20261216210000_payroll_schedule",
    ])
      await db.exec(
        await readFile("supabase/migrations/" + file + ".sql", "utf8"),
      );
    const periods = await readFile(
      "supabase/migrations/20261204193230_payroll_periods.sql",
      "utf8",
    );
    await db.exec(
      "drop table private.payroll_periods;create table auth.users(id uuid primary key);create schema workforce;create table workforce.people(id uuid);create function workforce.require_person() returns workforce.people language sql as $$select * from workforce.people limit 1$$;" +
        periods.split("create table private.payroll_payments")[0] +
        periods.slice(
          periods.indexOf(
            "create function private.payroll_employee_periodicity",
          ),
          periods.indexOf("create function private.payroll_pending_events"),
        ),
    );
    await db.exec(
      "create table private.payroll_team_rights(person uuid,identity_id uuid);alter table workforce.people add column user_id uuid,add column active boolean,add column access_role text;create function workforce.has_permission(workforce.people,text) returns boolean language sql as $$select true$$;",
    );
    await db.exec(
      await readFile(
        "supabase/migrations/20261216230000_payroll_leave.sql",
        "utf8",
      ),
    );
    await db.exec(
      `insert into private.payroll_intake values('${id}','${org}','Prueba','Cargo',2000000,null)`,
    );
    async function call(action: string, data = {}, fn = "planner") {
      return (
        await db.query<{ v: any }>(
          "select public.payroll_" + fn + "($1,$2,$3) v",
          [org, action, data],
        )
      ).rows[0].v;
    }
    assert.equal((await call("read")).intake.length, 1);
    const employee_id = await call("complete", {
      intake: id,
      full_name: "Prueba",
      job_title: "Cargo",
      department: "Área",
      document_number: "12345",
      document_type: "CC",
      contract_type: "Fijo",
      hired_on: "2026-01-01",
      active: true,
    });
    await assert.rejects(call("complete", { intake: id }));
    const plan = {
      employee_id,
      week: Array(7).fill(["07:00", "16:00", 60]),
      since: "2026-01-01",
    };
    await call("schedule", plan);
    assert.equal((await call("read")).plans.length, 1);
    const entry = {
      employee_id,
      work_date: "2026-01-10",
      check_in: "07:00",
      present: true,
    };
    await call("save_daily", { ...entry, check_out: "17:00" }, "input_action");
    const leave = async (action: string, data: object) =>
      (
        await db.query("select public.trefil_leave($1,$2,$3)", [
          org,
          action,
          data,
        ])
      ).rows;
    const request = {
      employee_id,
      start_on: "2026-01-02",
      a: "13:00",
      b: "16:00",
      mode: "recover",
      reason: "Solicitud",
    };
    await leave("leave", {
      ...request,
      content: "JVBERg==",
      mime: "application/pdf",
    });
    await assert.rejects(leave("leave", request));
    const event = (
      await db.query<{ id: string }>("select id from private.payroll_events")
    ).rows[0];
    const reviewer = crypto.randomUUID();
    await db.exec(
      `insert into public.profiles values('${reviewer}');insert into organization_members values('${org}','${reviewer}','owner',true,true);create or replace function auth.uid() returns uuid language sql as $$select '${reviewer}'::uuid$$;`,
    );
    await call(
      "decide_event",
      { id: event.id, status: "approved", reason: "Aprobación" },
      "input_action",
    );
    await leave("extend", { id: event.id, due: "2035-12-31" });
    await leave("file", { id: event.id });
    await leave("leave", {
      ...request,
      start_on: "2026-01-06",
      end_on: "2026-01-07",
      a: null,
      b: null,
      mode: "paid",
    });
    assert.equal(
      (
        await db.query(
          "select id from private.payroll_events where leave_minutes=480",
        )
      ).rows.length,
      2,
    );
    const credit = { id: event.id, day: entry.work_date, minutes: 30 };
    await leave("credit", credit);
    await assert.rejects(leave("credit", credit));
    const extra = {
      employee_id,
      start_on: entry.work_date,
      kind: "overtime",
      concept: "Extra",
      units: 1,
    };
    await assert.rejects(call("save_event", extra, "input_action"));
    await call("save_event", { ...extra, units: 0.5 }, "input_action");
    await leave("undo", credit);
    await assert.rejects(leave("credit", { ...credit, minutes: 31 }));
    await leave("credit", credit);
    await leave("leave", { ...request, start_on: "2026-01-03", mode: "paid" });
    await leave("leave", {
      ...request,
      start_on: "2026-01-04",
      mode: "unpaid",
    });
    await db.exec(`update private.payroll_events set status='approved',decided_at=now(),decided_by='${actor}',decision_reason='test' where kind='permission';
insert into private.payroll_salaries(organization_id,employee_id,effective_on,monthly_salary,monthly_hours,weekly_hours,created_by,approved_by,status) values('${org}','${employee_id}','2026-01-01',2400000,240,40,'${actor}','${actor}','approved');
insert into private.payroll_rules(organization_id,effective_on,source,minimum_salary,transport_allowance,health_employee_rate,pension_employee_rate,health_employer_rate,pension_employer_rate,arl_rate,compensation_rate,parafiscal_rate,bonus_rate,severance_rate,severance_interest_rate,vacation_rate,created_by) values('${org}','2026-01-01','Pruebas',1000000,0,0,0,0,0,0,0,0,0,0,0,0,'${actor}');
insert into private.payroll_periods(organization_id,starts_on,ends_on,basis_days) values('${org}','2026-01-01','2026-01-15',15),('${org}','2026-01-16','2026-01-31',15);
select private.payroll_calculate(p) from private.payroll_periods p where starts_on='2026-01-01';
update private.payroll_periods set approved_at=now() where starts_on='2026-01-01';`);
    await leave("leave", {
      ...request,
      start_on: "2026-01-05",
      mode: "unpaid",
    });
    await db.exec(
      `update private.payroll_events set status='approved',decided_at=now(),decided_by='${actor}',decision_reason='test' where start_on='2026-01-05';`,
    );
    for (let i = 0; i < 2; i++)
      await db.exec(
        "select private.payroll_calculate(p) from private.payroll_periods p where starts_on='2026-01-16'",
      );
    assert.deepEqual(
      (
        await db.query(
          "select amount::int n from private.payroll_items where code like 'leave_%'",
        )
      ).rows,
      [{ n: 30000 }, { n: 30000 }],
    );
    await db.exec(`create schema daily_cash;create function daily_cash.creator(uuid) returns boolean language sql as $$select false$$;
create table daily_cash.seen(person uuid,notice text,primary key(person,notice));create table daily_cash.journal(id uuid,version int,cancelled boolean,op text,amount bigint,account uuid,actor uuid,day date,created_at timestamptz);
create table daily_cash.accounts(id uuid,name text);
create table daily_cash.changes(id uuid,status text,reviewed timestamptz,created timestamptz,author uuid);
create table daily_cash.debt_balances(id uuid,due date,creditor text,document text,remaining numeric,owner_id uuid);
create table daily_cash.payments(entry uuid,debt uuid);create table daily_cash.obligations(id uuid,creditor text,document text,owner_id uuid);
create schema inventory_hub;insert into workforce.people(id) values(gen_random_uuid());
create table private.payroll_payments(id uuid,registered_by uuid,organization_id uuid,paid_on date);
create table inventory_hub.catalog_inventory_events(id uuid,kind text,reference text,occurred_on date,created_at timestamptz,actor uuid);
create schema plant_ops;create table plant_ops.events(request uuid,actor uuid,area text,action text,at_time timestamptz);create schema commerce;create schema jornada;
create function jornada.ready(uuid) returns boolean language sql as $$select true$$;
create table plant_ops.access(person uuid,profile text,delegated boolean default false);
create table workforce.tasks(id uuid,title text,status text,person_id uuid,assigned_by uuid,scheduled_on date,deadline date,updated_at timestamptz,completed_at timestamptz);
create table commerce.orders(id uuid,actor uuid,seq bigint,stage text,changed timestamptz);
`);
    const items = await db.query<{
      v: { items: { route: string; title: string }[] };
    }>("select public.trefil_inbox(null) as v");
    assert.ok(
      items.rows[0].v.items.some(
        (t) =>
          t.route === "#nomina/permisos" &&
          t.title.includes("Tiempo por reponer"),
      ),
    );
    assert.equal(
      items.rows[0].v.items.filter((t) =>
        t.title.includes("Descuento pendiente"),
      ).length,
      1,
    );
  } finally {
    await db.close();
  }
});
