import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
test("Fichas privadas, vigencia de turnos y registro parcial de entrada", async () => {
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
    const source_ref = await call("save_daily", entry, "input_action");
    await assert.rejects(call("schedule", plan));
    await call(
      "save_daily",
      { ...entry, check_out: "17:00", reason: "Salida" },
      "input_action",
    );
    await call(
      "save_event",
      {
        employee_id,
        start_on: entry.work_date,
        kind: "overtime",
        concept: "Normal",
        source_ref,
        units: 1,
      },
      "input_action",
    );
    await assert.rejects(
      call(
        "save_event",
        {
          employee_id,
          start_on: entry.work_date,
          kind: "overtime",
          source_ref,
          concept: "Otro",
          units: 1,
        },
        "input_action",
      ),
    );
    await call(
      "save_withholding",
      {
        employee_id,
        start_on: "2026-01-01",
        end_on: "2026-01-15",
        concept: "Anticipo",
        amount: 10000,
        support: "Acta 1",
      },
      "input_action",
    );
    await db.exec(
      "delete from role_permissions where permission_code='payroll.sensitive'",
    );
    assert.equal((await call("read")).intake.length, 0);
    await db.exec("delete from organization_members");
    await assert.rejects(call("read"));
    await db.exec(`alter table public.organizations add column slug text default 'trefielectric';
alter table public.profiles add column display_name text,add column active boolean default true;
create schema workforce;
create table workforce.people(user_id uuid,active boolean,full_name text,access_role text,id uuid primary key default gen_random_uuid());
insert into workforce.people values(auth.uid(),true,'Prueba','admin',gen_random_uuid());
create table workforce.permissions(code text,name text,description text,category text,module text,sort_order smallint);
insert into workforce.permissions values('test','test','test','test','test',1);
create table workforce.role_permissions(role_code text,permission_code text);
create function workforce.require_person() returns workforce.people language sql as $$ select * from workforce.people limit 1 $$;
create function workforce.has_permission(p workforce.people,k text) returns boolean language sql as $$ select exists(select from workforce.role_permissions where role_code=p.access_role and permission_code=k) $$;`);
    await db.exec(
      await readFile(
        "supabase/migrations/20261216213000_payroll_team.sql",
        "utf8",
      ),
    );
    await assert.rejects(call("read"));
    await db.exec(`insert into workforce.role_permissions values('admin','people_manage'),('admin','roles_manage');
    insert into workforce.people values(gen_random_uuid(),true,'Segundo','admin',gen_random_uuid());`);
    await assert.rejects(
      db.query(
        "select public.trefil_payroll_rights(id,array['read']) from workforce.people where user_id=auth.uid()",
      ),
    );
    await db.exec(
      "create or replace function workforce.require_person() returns workforce.people language sql as $$select * from workforce.people where user_id<>auth.uid() limit 1$$;select public.trefil_payroll_rights(id,array['read','sensitive','manage']) from workforce.people where user_id=auth.uid();",
    );
    await db.exec(
      "create or replace function workforce.require_person() returns workforce.people language sql as $$select * from workforce.people where user_id=auth.uid() limit 1$$;",
    );
    await db.query("select public.trefil_payroll_session()");
    assert.equal((await call("read")).intake.length, 1);
    await db.exec("update workforce.people set active=false");
    await assert.rejects(call("read"));
  } finally {
    await db.close();
  }
});
