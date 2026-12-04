import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("Control de pagos protege el corte interno y solo entrega un corte público aprobado", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  const filename = (await readdir(migrations)).find(file => file.endsWith("_control_pagos_documental_2026.sql"));
  assert.ok(filename);

  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema developer;
    create schema workforce;
    create schema plant_ops;
    create schema jornada;
    create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable
    as $$ select coalesce(nullif(current_setting('test.jwt', true), '')::jsonb, '{}'::jsonb) $$;
    create function jornada.preview_enabled() returns boolean language sql stable as $$ select true $$;
    create table workforce.people (id uuid, user_id uuid, active boolean, removed_at timestamptz);
    create table plant_ops.access (person uuid, profile text);
    create table developer.recovered_documents (
      sha256_hex text unique, content bytea, source_path text, source_url text
    );
  `);

  const isolation = (await readdir(migrations)).find(file => file.endsWith("_aislar_rpc_control_pagos.sql"));
  assert.ok(isolation);
  await db.exec(await readFile(new URL(filename, migrations), "utf8"));
  await db.exec(await readFile(new URL(isolation, migrations), "utf8"));
  const privateCut = { detail: true, months: [{ name: "Proveedor de prueba" }] };
  const publicCut = { detail: false, months: [{ count: 1 }] };
  const folder = "TREFIL os/01 - Documentación original/2026/2. Control de pagos";

  await db.query("insert into developer.recovered_documents values ('internal', convert_to($1,'UTF8'), $3, null), ('publication', convert_to($2,'UTF8'), $3, null)",
    [JSON.stringify(privateCut), JSON.stringify(publicCut), folder]);
  await db.exec("insert into control_pagos.releases values ('internal', 'internal'); set role anon;");
  const snapshot = async () => (await db.query("select public.control_pagos_snapshot_2026() as data")).rows[0].data;

  assert.equal(await snapshot(), null);
  await assert.rejects(db.query("select * from control_pagos.releases"), /permission denied/);

  await db.exec("reset role; insert into control_pagos.releases values ('public', 'publication'); set role anon;");
  assert.deepEqual(await snapshot(), publicCut);

  await db.exec("reset role; set role authenticated;");
  assert.deepEqual(await snapshot(), publicCut);
  await db.exec("reset role; insert into workforce.people values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', true, null); insert into plant_ops.access values ('10000000-0000-4000-8000-000000000001', 'CREADOR'); select set_config('test.uid','20000000-0000-4000-8000-000000000001',false); set role authenticated;");
  assert.deepEqual(await snapshot(), privateCut);
  await db.query("select set_config('test.jwt',$1,false)", [JSON.stringify({client_id: "delegated"})]);
  assert.deepEqual(await snapshot(), publicCut);
});
