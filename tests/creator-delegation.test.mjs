import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("La delegación mantiene un titular y solo este puede retirarla", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const owner = "90000000-0000-4000-8000-000000000001",
    other = "90000000-0000-4000-8000-000000000002";
  await db.exec(`create role anon;create role authenticated;
 create schema plant_ops;create schema workforce;create schema auth;
 grant usage on schema plant_ops to authenticated;
 create table workforce.people(id uuid primary key,full_name text);
 create table plant_ops.access(person uuid primary key,profile text,rights text[] default '{}');
 create unique index plant_one_creator on plant_ops.access(profile) where profile='CREADOR';
 create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
 create function workforce.require_person() returns workforce.people language sql as $$select p from workforce.people p where id=current_setting('test.actor')::uuid$$;
 insert into workforce.people values ('${owner}','Titular'),('${other}','Delegado');
 insert into plant_ops.access values ('${owner}','CREADOR');`);
  await db.exec(
    await readFile(
      new URL(
        "../supabase/migrations/20261204173002_delegated_creator.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await assert.rejects(
    db.query("insert into plant_ops.access values ($1,'CREADOR')", [other]),
    /unique/,
  );
  await db.query(
    "insert into plant_ops.access(person,profile,delegated) values ($1,'CREADOR',true)",
    [other],
  );
  await db.query(
    "insert into plant_ops.creator_delegations(person,basis) values ($1,'prueba')",
    [other],
  );
  await db.exec("set role authenticated");
  const as = (id) => db.query("select set_config('test.actor',$1,false)", [id]);
  const revoke = (id) =>
    db.query("select public.creator_delegates($1) as members", [id]);
  await as(other);
  await assert.rejects(revoke(owner), /titular/);
  await as(owner);
  assert.equal((await revoke(null)).rows[0].members.length, 1);
  await assert.rejects(revoke(owner), /activa/);
  assert.deepEqual((await revoke(other)).rows[0].members, []);
  await db.exec("reset role;set role anon");
  await assert.rejects(revoke(null), /permission denied/);
});
