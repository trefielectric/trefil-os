import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { parseInventory, readAttachment, receiveUpload } from "../supabase/functions/trefil-mcp/chat-files.ts";

const bytes = text => new TextEncoder().encode(text);
const original = "Referencia;Cantidad;Color\r\nCable;1,5;Azul\r\nBobina;;Rojo";
const migrationDir = new URL("../supabase/migrations/", import.meta.url);
async function migration(suffix) {
  const file = (await readdir(migrationDir)).find(name => name.endsWith(suffix+".sql"));
  return readFile(new URL(file,migrationDir),"utf8");
}

test("el conector reconoce CSV, conserva vacíos y rechaza archivos y filas incompletas", async () => {
  const parsed=await parseInventory(bytes("Título\n"+original),{fila_encabezados:2});
  assert.equal(parsed.rows[0].quantity,"1.5");assert.equal(parsed.rows[1].quantity,undefined);
  assert.deepEqual(parsed.rows[1].original,{Referencia:"Bobina",Cantidad:"",Color:"Rojo"});
  await assert.rejects(parseInventory(bytes("Referencia;Cantidad\nCable;sin comprobar"),{}),/fila 2/);
  await assert.rejects(readAttachment({file_id:"a",download_url:"https://invalid.test/a"}),/adjunto/);
  const expired=()=>Promise.resolve(new Response(null,{status:403}));
  await assert.rejects(readAttachment({file_id:"a",download_url:"https://files.oaiusercontent.com/a"},expired),/adjuntarlo/);
});

test("un adjunto autorizado queda disponible como lote y original, con deduplicación y control de lectura", async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema workforce;create schema developer;create schema inventory_hub;create schema jornada;
    grant usage on schema workforce,developer,inventory_hub,jornada to authenticated;
    create table workforce.people(id uuid primary key,full_name text,permissions text[]);
    create function workforce.require_person() returns workforce.people language sql stable security definer as $$select p from workforce.people p where id=current_setting('test.person')::uuid$$;
    create function workforce.has_permission(p workforce.people,k text) returns boolean language sql stable as $$select k=any(p.permissions)$$;
    create function developer.require_oauth_actor() returns workforce.people language plpgsql stable security definer as $$
      declare p workforce.people:=workforce.require_person(); begin if not coalesce(workforce.has_permission(p,'ai_connect'),false) then raise exception 'no autorizado' using errcode='42501';end if;return p;end $$;
    create function developer.oauth_profile() returns jsonb language sql as $$select '{"tools":["trefil_get_profile"]}'::jsonb$$;
    create function public.developer_oauth_profile() returns jsonb language sql as $$select developer.oauth_profile()$$;
    create function jornada.check_request() returns void language plpgsql as $$begin raise exception 'Abre tu jornada';end$$;
  `);
  await db.exec(await migration("inventory_uploaded_document_batches"));
  await db.exec(await migration("recepcion_archivos_chatgpt"));
  await db.exec(`
    create schema auth;
    create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
    create schema plant_ops;
    create table plant_ops.access(person uuid,profile text);
    create table plant_ops.document_batches(id uuid primary key,folder_path text,imported_at timestamptz);
    create table plant_ops.document_imports(id uuid primary key,batch_id uuid,filename text,content bytea);
    create function jornada.ready(uuid) returns boolean language sql as $$select true$$;
  `);
  await db.exec(await migration("bandeja_documental_unificada"));
  const owner="90000000-0000-4000-8000-000000000001", reader="90000000-0000-4000-8000-000000000002";
  await db.exec(`insert into workforce.people values ('${owner}','Usuario de prueba',array['ai_connect','documents_upload','inventory_register','inventory_view']),('${reader}','Lector',array['ai_connect']);
    select set_config('test.person','${owner}',false);set role authenticated;`);
  const scalar=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
  const client={rpc:async(name,a)=>{try{
    const result=name==="developer_receive_onedrive" ? await scalar("select public.developer_receive_onedrive($1,$2,$3,$4,$5)",[a.p_name,a.p_mime,a.p_content,a.p_url,a.p_size]) : await scalar("select public.developer_receive_chat_upload($1,$2,$3,$4,$5,$6,$7,$8)",[a.p_name,a.p_mime,a.p_content,a.p_type,a.p_period,a.p_cutoff,a.p_sheet,JSON.stringify(a.p_rows)]);
    return {data:result,error:null};
  }catch(error){return {data:null,error};}}};
  t.mock.method(globalThis,"fetch",async()=>new Response(original,{headers:{"content-type":"text/csv"}}));
  const args={archivo:{file_id:"file-ejemplo",file_name:"prueba.csv",download_url:"https://files.oaiusercontent.com/prueba"},tipo:"materia_prima",periodo:"prueba"};
  const call=async()=>{const res=await receiveUpload(client,"trefil_importar_inventario",args);assert.notEqual(res.isError,true,res.content[0].text);return JSON.parse(res.content[0].text);};
  const first=await call(), again=await call();
  assert.equal(first.filas_en_lote,2);assert.equal(first.comprobante,again.comprobante);assert.equal(again.repetido,true);
  assert.equal((await scalar("select public.inventory_documents_batches()")).length,1);
  const snapshot=await scalar("select public.inventory_documents_snapshot($1,'',1)",[first.lote]);
  assert.equal(snapshot.items[0].documented_quantity,1.5);assert.equal(snapshot.counted,0);
  assert.equal(snapshot.items[1].documented_quantity,null);
  assert.equal((await scalar("select public.chat_uploads()")).total,1);
  const file=await scalar("select public.chat_uploads($1,0)",[first.comprobante]);
  assert.equal(Buffer.from(file.content,"base64").toString(),original);
  await scalar("select set_config('request.path','/rpc/developer_receive_chat_upload',false)");
  await db.query("select jornada.check_request()");
  await scalar("select set_config('request.path','/rpc/other_operation',false)");
  await assert.rejects(db.query("select jornada.check_request()"),/jornada/);
  const profile=await scalar("select public.developer_oauth_profile()");assert.ok(profile.tools.includes("trefil_importar_inventario"));
  const text=await receiveUpload(client,"trefil_guardar_texto",{nombre:"Novedad",texto:"Texto de prueba"});assert.notEqual(text.isError,true,text.content[0].text);
  const driveArgs={archivo:args.archivo,origen:"https://trefielectric-my.sharepoint.com/Documents/prueba.csv",bytes:Buffer.byteLength(original)};
  const imported=await receiveUpload(client,"trefil_importar_onedrive",driveArgs);
  assert.notEqual(imported.isError,true,imported.content[0].text);
  const received=JSON.parse(imported.content[0].text);
  assert.equal(received.origen,"OneDrive");assert.match(received.sha256,/^[a-f0-9]{64}$/);
  const retry=JSON.parse((await receiveUpload(client,"trefil_importar_onedrive",driveArgs)).content[0].text);
  assert.equal(retry.comprobante,received.comprobante);
  assert.ok((await scalar("select public.chat_uploads()")).files.some(f=>f.source==="OneDrive · ChatGPT"&&f.id===received.comprobante));
  assert.equal((await receiveUpload(client,"trefil_importar_onedrive",{...driveArgs,bytes:1})).isError,true);
  assert.equal((await receiveUpload(client,"trefil_importar_onedrive",{...driveArgs,origen:"https://example.com/a"})).isError,true);
  const viaWeb=await scalar("select public.receive_platform_file($1,$2,$3)",["prueba.csv","text/csv",Buffer.from(original).toString("base64")]);
  assert.equal(viaWeb,received.comprobante);
  await scalar("select set_config('test.person',$1,false)",[reader]);
  assert.equal((await scalar("select public.chat_uploads()")).total,0);
  await assert.rejects(db.query("select public.chat_uploads($1,0)",[first.comprobante]),/acceso/);
  assert.ok(!(await scalar("select public.developer_oauth_profile()")).tools.includes("trefil_importar_inventario"));
  assert.equal((await receiveUpload(client,"trefil_importar_inventario",args)).isError,true);
  await assert.rejects(db.query("select public.inventory_documents_batches()"),/permiso/);
  await db.exec("reset role;set role anon");
  await assert.rejects(db.query("select public.chat_uploads()"),/permission denied/);
});
