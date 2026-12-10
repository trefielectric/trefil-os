import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const ids = {
  org: '10000000-0000-4000-8000-000000000001', otherOrg: '10000000-0000-4000-8000-000000000002',
  location: '20000000-0000-4000-8000-000000000001', otherLocation: '20000000-0000-4000-8000-000000000002',
  secondLocation: '20000000-0000-4000-8000-000000000003',
  owner: '30000000-0000-4000-8000-000000000001', approver: '30000000-0000-4000-8000-000000000002',
  treasury: '30000000-0000-4000-8000-000000000003', auditor: '30000000-0000-4000-8000-000000000004',
  outsider: '30000000-0000-4000-8000-000000000005',
  cash: '40000000-0000-4000-8000-000000000001', bank: '40000000-0000-4000-8000-000000000002',
  income: '40000000-0000-4000-8000-000000000003', equity: '40000000-0000-4000-8000-000000000004',
  otherAccount: '40000000-0000-4000-8000-000000000005', secondAccount: '40000000-0000-4000-8000-000000000006',
  liability: '40000000-0000-4000-8000-000000000007', expense: '40000000-0000-4000-8000-000000000008',
};

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create schema auth; create schema storage;
    create role anon; create role authenticated; create role service_role;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal',coalesce(nullif(current_setting('request.jwt.claim.aal',true),''),'aal1'))$$;
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null,name text not null,unique(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema public,auth,storage to anon,authenticated,service_role;
    grant execute on function auth.uid(),auth.jwt() to anon,authenticated,service_role;
    grant select,insert on storage.objects to authenticated;
  `);
  const files = (await readdir(new URL('../supabase/migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 2, 'Versioned schema and storage migrations exist');
  for (const file of files) {
    const sql = await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8');
    // This data migration expects an existing administrator. Supply that
    // prerequisite only in the isolated database, without a login.
    if (file.endsWith('_assign_creator_profile_to_owner.sql')) {
      const owner = sql.match(/owner_id uuid := '([0-9a-f-]+)'/)?.[1];
      assert.ok(owner);
      await db.query(`insert into workforce.people(id,email,identifier_hash,identifier_last_four,full_name,job_title,area,access_role)
        values($1,'migration@example.test',repeat('e',64),'9999','Perfil de prueba','Administrador','Pruebas','admin')`, [owner]);
    }
    await db.exec(sql);
  }
  await db.exec(`
    insert into auth.users(id,email) values
      ('${ids.owner}','owner@example.test'),('${ids.approver}','approver@example.test'),('${ids.treasury}','treasury@example.test'),
      ('${ids.auditor}','auditor@example.test'),('${ids.outsider}','outsider@example.test');
    insert into workforce.people(user_id,email,identifier_hash,identifier_last_four,full_name,job_title,area,access_role)
      select id,email,md5(id::text)||md5(id::text),'0000','Operador de prueba','Operador','Pruebas','employee' from auth.users;
    insert into workforce.shifts(id,person_id,arrived_at,reviewed_at)
      select gen_random_uuid(),id,now(),now() from workforce.people;
    insert into public.profiles(id,display_name) select id,'Persona ficticia de prueba' from auth.users;
    insert into public.organizations(id,name,slug) values ('${ids.org}','Empresa ficticia A','fixture-a'),('${ids.otherOrg}','Empresa ficticia B','fixture-b');
    insert into public.locations(id,organization_id,name) values
      ('${ids.location}','${ids.org}','Sede ficticia A'),('${ids.otherLocation}','${ids.otherOrg}','Sede ficticia B'),('${ids.secondLocation}','${ids.org}','Sede ficticia C');
    insert into public.organization_members(organization_id,user_id,role_code,all_locations,location_ids) values
      ('${ids.org}','${ids.owner}','owner',true,'{}'),('${ids.org}','${ids.approver}','admin',true,'{}'),
      ('${ids.org}','${ids.treasury}','treasury',false,'{${ids.location}}'),('${ids.org}','${ids.auditor}','auditor',true,'{}'),
      ('${ids.otherOrg}','${ids.outsider}','owner',true,'{}');
    insert into public.accounts(id,organization_id,location_id,name,kind,ledger_class,custodian) values
      ('${ids.cash}','${ids.org}','${ids.location}','Caja ficticia','cash','asset','Tesorería ficticia'),
      ('${ids.bank}','${ids.org}','${ids.location}','Banco ficticio','bank','asset','Tesorería ficticia'),
      ('${ids.income}','${ids.org}','${ids.location}','Ingreso ficticio','ledger','income','Contabilidad ficticia'),
      ('${ids.equity}','${ids.org}','${ids.location}','Patrimonio ficticio','ledger','equity','Contabilidad ficticia'),
      ('${ids.liability}','${ids.org}','${ids.location}','Obligaciones ficticias','ledger','liability','Contabilidad ficticia'),
      ('${ids.expense}','${ids.org}','${ids.location}','Intereses ficticios','ledger','expense','Contabilidad ficticia'),
      ('${ids.otherAccount}','${ids.otherOrg}','${ids.otherLocation}','Cuenta otra empresa','cash','asset','Responsable ficticio'),
      ('${ids.secondAccount}','${ids.org}','${ids.secondLocation}','Cuenta otra sede','cash','asset','Responsable ficticio');
  `);
  return db;
}

async function asUser(db: PGlite, id: string | null, role = 'authenticated', aal = 'aal2') {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? '']);
  await db.query("select set_config('request.jwt.claim.aal',$1,false)", [aal]);
  await db.exec(`set role ${role}`);
}

function lines(amount = '100.01', cash = ids.cash, opposite = ids.income) {
  return [{ account_id: cash, debit: amount, credit: '0.00' }, { account_id: opposite, debit: '0.00', credit: amount }];
}

async function submit(db: PGlite, key: string, entries = lines(), kind = 'income', reversal: string | null = null) {
  const result = await db.query<{ id: string }>(`select public.submit_financial_transaction($1,$2,$3,$4,'2026-01-02','Operación ficticia de prueba','Contraparte ficticia','Clasificado',$5,null,$6) id`, [ids.org, ids.location, key, kind, JSON.stringify(entries), reversal]);
  return result.rows[0].id;
}

test('Payroll: a frozen approval and two Caja destinations settle one net wage', async () => {
  const db = await setup();
  try {
    const person = '70000000-0000-4000-8000-000000000001';
    const monthlyPerson = '70000000-0000-4000-8000-000000000002';
    const support1 = '71000000-0000-4000-8000-000000000001';
    const support2 = '71000000-0000-4000-8000-000000000002';
    const org = ids.org;
    await db.exec(`
      insert into private.payroll_employees(id,organization_id,full_name,document_type,document_number,department,job_title,hired_on,contract_type,created_by)
      values ('${person}','${org}','Persona de prueba','CC','000001234','Operaciones','Operario','2026-01-01','Indefinido','${ids.owner}'),
        ('${monthlyPerson}','${org}','Persona con nómina mensual','CC','000008765','Operaciones','Inspector','2026-01-01','Indefinido','${ids.owner}');
      insert into private.payroll_salaries(organization_id,employee_id,effective_on,monthly_salary,monthly_hours,weekly_hours,transport_eligible,lunch_cost,status,created_by,approved_by,periodicity)
      values ('${org}','${person}','2026-01-01',2100000,210,42,true,7000,'approved','${ids.owner}','${ids.approver}','semimonthly'),
        ('${org}','${monthlyPerson}','2026-01-01',3100000,210,42,false,0,'approved','${ids.owner}','${ids.approver}','monthly');
      insert into private.payroll_rules(organization_id,effective_on,source,minimum_salary,transport_allowance,health_employee_rate,pension_employee_rate,
        health_employer_rate,pension_employer_rate,arl_rate,compensation_rate,parafiscal_rate,bonus_rate,severance_rate,severance_interest_rate,vacation_rate,overtime_rates,created_by)
      values ('${org}','2026-01-01','Parámetros ficticios',1500000,249096,4,4,0,12,0,0,0,0,0,0,0,'{"Extra diurna":125}','${ids.owner}');
      insert into private.payroll_daily(organization_id,employee_id,work_date,present,lunch,created_by,updated_by)
      values ('${org}','${person}','2026-10-19',true,true,'${ids.owner}','${ids.owner}');
      insert into private.payroll_events(organization_id,employee_id,kind,start_on,end_on,units,concept,amount,status,support,created_by,decided_by)
      values ('${org}','${person}','overtime','2026-10-19','2026-10-19',2,'Extra diurna',null,'approved',null,'${ids.owner}','${ids.approver}'),
        ('${org}','${person}','fondetrefil','2026-10-20','2026-10-20',null,'Descuento del fondo',155000,'approved','REF-NOM','${ids.owner}','${ids.approver}');
      insert into public.attachments(id,organization_id,location_id,object_path,name,mime_type,size_bytes,sha256,uploaded_by)
      values ('${support1}','${org}','${ids.location}','${org}/${ids.location}/${support1}/transferencia.pdf','Transferencia.pdf','application/pdf',100,repeat('a',64),'${ids.owner}'),
        ('${support2}','${org}','${ids.location}','${org}/${ids.location}/${support2}/transferencia.pdf','Transferencia.pdf','application/pdf',100,repeat('b',64),'${ids.owner}');
    `);
    const command = async (name: string, action: string, payload: object) =>
      (await db.query<{ id: string }>(`select public.${name}($1,$2,$3) id`, [org, action, JSON.stringify(payload)])).rows[0].id;
    const periodRead = async () =>
      (await db.query<{ snapshot: {
        periods: { id: string; status: string; pending_events: number }[];
        lines: {
          id: string; period_id: string; employee_id: string; earnings: string; net_pay: string; net_before_fund: string;
          lunch_cost: string; fund_deductions: string;
        }[];
        payments: { reversed: boolean }[];
      } }>('select public.payroll_periods($1) snapshot', [org])).rows[0].snapshot;

    await asUser(db, ids.owner, 'authenticated', 'aal1');
    await assert.rejects(periodRead(), /no tiene acceso/);
    await asUser(db, ids.owner);
    const period = await command('payroll_period_command', 'create', { starts_on: '2026-10-16', ends_on: '2026-10-31' });
    await assert.rejects(command('payroll_period_command', 'create', { starts_on: '2026-10-15', ends_on: '2026-10-22' }), /se cruza/);
    await command('payroll_period_command', 'calculate', { period_id: period });
    assert.equal((await periodRead()).periods[0].status, 'calculated');
    await assert.rejects(command('payroll_period_command', 'approve', { period_id: period }), /otra persona/);
    await asUser(db, ids.approver);
    await command('payroll_period_command', 'approve', { period_id: period });
    const approved = await periodRead();
    const line = approved.lines[0];
    assert.deepEqual([line.earnings,line.net_before_fund,line.net_pay,line.fund_deductions,line.lunch_cost],
      ['1199548.00','1113548.00','958548.00','155000.00','7000.00']);
    assert.equal(approved.payments.length, 0);
    await assert.rejects(command('payroll_period_command', 'calculate', { period_id: period }), /aprobada/);

    const wage = {
      line_id: line.id, destination: 'employee', account_id: ids.bank, counterpart_id: ids.expense,
      support_id: support1, reference: 'TRANSFER-COL-001', paid_on: '2026-11-01', amount: '958548.00',
    };
    const fund = {
      ...wage, destination: 'fund', counterpart_id: ids.liability, support_id: support2,
      reference: 'TRANSFER-FUNDO-002', amount: '155000.00',
    };
    const wagePayment = await command('payroll_cash_command', 'register', wage);
    assert.equal(await command('payroll_cash_command', 'register', wage), wagePayment);
    assert.equal((await periodRead()).periods[0].status, 'partial');
    await assert.rejects(command('payroll_cash_command', 'register', { ...fund, support_id: support1 }), /comprobante ya está aplicado/);
    await assert.rejects(command('payroll_cash_command', 'register', { ...fund, amount: '155001.00' }), /excede el saldo/);
    const fundPayment = await command('payroll_cash_command', 'register', fund);
    assert.equal((await periodRead()).periods[0].status, 'paid');
    await assert.rejects(command('payroll_period_command', 'close', { period_id: period }), /requiere conciliar/);
    await command('payroll_cash_command', 'reconcile', { payment_id: wagePayment, support_id: support1, reason: 'Extracto revisado' });
    await command('payroll_cash_command', 'reconcile', { payment_id: fundPayment, support_id: support2, reason: 'Extracto revisado' });
    await command('payroll_period_command', 'close', { period_id: period });
    assert.equal((await periodRead()).periods[0].status, 'closed');
    const totals = await db.query<{ debit: string }>(`
      select sum(e.debit)::text debit from public.transaction_entries e join public.financial_transactions t on t.id=e.transaction_id
      where t.source='payroll' and e.account_id=$1
    `, [ids.expense]);
    assert.equal(totals.rows[0].debit,'958548.00');
    const cash = await db.query<{ total: string }>(`
      select sum(e.credit)::text total from public.transaction_entries e join public.financial_transactions t on t.id=e.transaction_id
      where t.source='payroll' and e.account_id=$1
    `, [ids.bank]);
    assert.equal(cash.rows[0].total,'1113548.00');
    const monthly = await command('payroll_period_command', 'create', {
      starts_on: '2026-10-01', ends_on: '2026-10-31', periodicity: 'monthly',
    });
    await command('payroll_period_command', 'calculate', { period_id: monthly });
    const monthlyLines = (await periodRead()).lines.filter(row => row.period_id === monthly);
    assert.deepEqual(monthlyLines.map(row => [row.employee_id,row.earnings]), [[monthlyPerson,'3100000.00']]);
  } finally {
    await db.close();
  }
});

test('PostgreSQL: RLS, append-only ledger, approval and idempotency invariants', async t => {
  const db = await setup();
  try {
    await t.test('every exposed business table has RLS and no anonymous access', async () => {
      const result = await db.query<{ tablename: string }>("select tablename from pg_tables where schemaname='public' and not rowsecurity");
      assert.deepEqual(result.rows, []);
      await asUser(db, null, 'anon');
      await assert.rejects(db.query('select * from public.accounts'), /permission denied/);
      await assert.rejects(submit(db, 'anon-reject-0001'), /permission denied/);
    });

    await t.test('organization and location policies prevent cross-scope reads and writes', async () => {
      await asUser(db, ids.treasury);
      const result = await db.query<{ id: string }>('select id from public.accounts');
      assert.equal(result.rows.length, 6);
      assert.equal(result.rows.some(r => r.id === ids.otherAccount || r.id === ids.secondAccount), false);
      await assert.rejects(submit(db, 'scope-cross-0001', lines('10.00', ids.otherAccount)), /fuera de la sede/);
      await assert.rejects(submit(db, 'scope-cross-0002', lines('10.00', ids.secondAccount)), /fuera de la sede/);
      await assert.rejects(db.query("select public.create_financial_account($1,$2,'No autorizada','cash','Prueba')", [ids.org, ids.secondLocation]), /Acceso no autorizado/);
    });

    await t.test('financial read and write access requires verified AAL2, even for the owner', async () => {
      await asUser(db, ids.owner, 'authenticated', 'aal1');
      assert.equal((await db.query('select * from public.accounts')).rows.length, 0);
      assert.equal((await db.query('select * from public.financial_transactions')).rows.length, 0);
      assert.equal((await db.query('select * from public.account_balances')).rows.length, 0);
      await assert.rejects(submit(db, 'aal1-reject-0001'), /Acceso no autorizado/);
      await asUser(db, ids.owner);
      assert.ok((await db.query('select * from public.accounts')).rows.length > 0);
    });

    await t.test('direct writes are forbidden even to an owner; API validates money and balance', async () => {
      await asUser(db, ids.owner);
      await assert.rejects(db.query("update public.accounts set name='Alterado' where id=$1", [ids.cash]), /permission denied/);
      await assert.rejects(submit(db, 'unbalanced-0001', [lines()[0], { ...lines()[1], credit: '99.00' }]), /no equilibrado/);
      await assert.rejects(submit(db, 'decimal-reject-0001', lines('0.001')), /decimal inválido/);
      await assert.rejects(submit(db, 'decimal-reject-0002', lines('1e5')), /decimal inválido/);
      await assert.rejects(submit(db, 'single-entry-0001', [lines()[0]]), /2 a 100 partidas/);
      await assert.rejects(submit(db, 'false-income-0001', lines('10.00', ids.cash, ids.equity)), /clasificación contable inválida/);
      await submit(db, 'loan-incoming-0001', lines('10.00', ids.cash, ids.liability), 'loan');
      await db.exec('reset role');
      await assert.rejects(db.exec(`begin;
        insert into public.financial_transactions(id,organization_id,location_id,kind,occurred_on,description,idempotency_key,request_fingerprint,requested_by)
        values('60000000-0000-4000-8000-000000000001','${ids.org}','${ids.location}','adjustment','2026-01-02','Asiento ficticio inválido','deferred-balance-0001','{}','${ids.owner}');
        insert into public.transaction_entries(organization_id,location_id,transaction_id,account_id,debit,credit) values
        ('${ids.org}','${ids.location}','60000000-0000-4000-8000-000000000001','${ids.cash}',10,0),
        ('${ids.org}','${ids.location}','60000000-0000-4000-8000-000000000001','${ids.equity}',0,9);
        commit;`), /no equilibrado/);
      await db.exec('rollback');
    });

    let posted: string;
    await t.test('exact decimal posting and duplicate retries produce one journal', async () => {
      await asUser(db, ids.treasury);
      posted = await submit(db, 'idempotency-0001');
      assert.equal(await submit(db, 'idempotency-0001'), posted);
      await assert.rejects(submit(db, 'idempotency-0001', lines('100.02')), /otro contenido/);
      const balance = await db.query<{ balance: string }>('select balance::text from public.account_balances where account_id=$1', [ids.cash]);
      assert.equal(balance.rows[0].balance, '110.01');
    });

    await t.test('large and sensitive operations require a different authorized approver', async () => {
      await asUser(db, ids.owner);
      const pending = await submit(db, 'large-payment-0001', lines('5000000.00'));
      const status = await db.query<{ status: string }>('select status from public.financial_transactions where id=$1', [pending]);
      assert.equal(status.rows[0].status, 'pending');
      await assert.rejects(db.query('select public.decide_financial_transaction($1,true,$2)', [pending, 'Aprobación propia']), /su propia solicitud/);
      await asUser(db, ids.treasury);
      await assert.rejects(db.query('select public.decide_financial_transaction($1,true,$2)', [pending, 'Aprobación tesorero']), /Acceso no autorizado/);
      await asUser(db, ids.approver);
      await db.query('select public.decide_financial_transaction($1,true,$2)', [pending, 'Soporte verificado por segunda persona']);
      await assert.rejects(db.query('select public.decide_financial_transaction($1,true,$2)', [pending, 'Repetida aprobación']), /ya decidida/);
    });

    await t.test('transfer requires compensating cash or bank accounts', async () => {
      await asUser(db, ids.treasury);
      await assert.rejects(submit(db, 'bad-transfer-0001', lines('10.00'), 'transfer'), /dos cuentas de tesorería/);
      await submit(db, 'good-transfer-0001', lines('10.00', ids.cash, ids.bank), 'transfer');
    });

    await t.test('posted journal and evidence cannot be edited or deleted, even by operator SQL', async () => {
      await db.exec('reset role');
      await assert.rejects(db.query('delete from public.financial_transactions where id=$1', [posted!]), /inmutable/);
      await assert.rejects(db.query("update public.financial_transactions set description='Nueva descripción' where id=$1", [posted!]), /inmutable/);
      await assert.rejects(db.query('update public.transaction_entries set debit=999 where transaction_id=$1 and debit>0', [posted!]), /inmutable/);
      await assert.rejects(db.query('insert into public.transaction_entries(organization_id,location_id,transaction_id,account_id,debit,credit) values($1,$2,$3,$4,1,0)', [ids.org, ids.location, posted!, ids.bank]), /agregar partidas/);
      await assert.rejects(db.query('delete from public.audit_events'), /inmutable/);
    });

    await t.test('reversal must exactly offset the original and is unique', async () => {
      await asUser(db, ids.treasury);
      const reversed = lines().map(e => ({ account_id: e.account_id, debit: e.credit, credit: e.debit }));
      await assert.rejects(submit(db, 'bad-reversal-0001', lines('1.00'), 'reversal', posted!), /compensar exactamente/);
      const reversalId = await submit(db, 'good-reversal-0001', reversed, 'reversal', posted!);
      assert.equal((await db.query<{ status: string }>('select status from public.financial_transactions where id=$1', [reversalId])).rows[0].status, 'pending');
      await assert.rejects(submit(db, 'dup-reversal-0001', reversed, 'reversal', posted!), /one_reversal/);
      await asUser(db, ids.approver);
      await db.query('select public.decide_financial_transaction($1,true,$2)', [reversalId, 'Reverso revisado independientemente']);
      const original = await db.query<{ status: string }>('select status from public.financial_transactions where id=$1', [posted!]);
      assert.equal(original.rows[0].status, 'posted', 'Original remains immutable; balance includes compensating posting');
    });

    await t.test('auditor is read-only; revoked members and disabled profiles lose access immediately', async () => {
      await asUser(db, ids.auditor);
      assert.ok((await db.query('select * from public.account_balances')).rows.length > 0);
      await assert.rejects(submit(db, 'auditor-reject-0001'), /Acceso no autorizado/);
      await db.exec('reset role');
      await db.query('update public.organization_members set active=false where user_id=$1', [ids.treasury]);
      await asUser(db, ids.treasury);
      assert.equal((await db.query('select * from public.accounts')).rows.length, 0);
      await assert.rejects(submit(db, 'revoked-reject-0001'), /Acceso no autorizado/);
      await db.exec('reset role');
      await db.query('update public.organization_members set active=true where user_id=$1', [ids.treasury]);
      await db.query('update public.profiles set active=false where id=$1', [ids.treasury]);
      await asUser(db, ids.treasury);
      assert.equal((await db.query('select * from public.accounts')).rows.length, 0);
      await db.exec('reset role');
      await db.query('update public.profiles set active=true where id=$1', [ids.treasury]);
    });

    await t.test('debt allocations are atomic, pending until approved, and cannot overpay principal', async () => {
      await asUser(db, ids.owner);
      const debtResult = await db.query<{ id: string }>("select public.create_debt($1,$2,'Acreedor ficticio','loan','1000.00','2026-01-01','1.5',12,15,'fixed_payment') id", [ids.org, ids.location]);
      const debt = debtResult.rows[0].id;
      await assert.rejects(db.query("select public.record_debt_payment($1,$2,$3,$4,'2025-12-31','100.00','0.00','before-debt-0001','Pago cronológicamente inválido')", [debt, ids.cash, ids.liability, ids.expense]), /preceder al desembolso/);
      const args = [debt, ids.cash, ids.liability, ids.expense, '100.00', '15.00', 'debt-payment-0001'];
      const payResult = await db.query<{ id: string }>("select public.record_debt_payment($1,$2,$3,$4,'2026-01-02',$5,$6,$7,'Cuota ficticia') id", args);
      const payment = payResult.rows[0].id;
      const duplicate = await db.query<{ id: string }>("select public.record_debt_payment($1,$2,$3,$4,'2026-01-02',$5,$6,$7,'Cuota ficticia') id", args);
      assert.equal(duplicate.rows[0].id, payment);
      const row = (await db.query<{ transaction_id: string; status: string; total: string }>('select dp.transaction_id,dp.status,sum(pa.amount)::text total from public.debt_payments dp join public.payment_allocations pa on pa.payment_id=dp.id where dp.id=$1 group by dp.id', [payment])).rows[0];
      assert.equal(row.status, 'pending');assert.equal(row.total, '115.00');
      await assert.rejects(db.query("select public.record_debt_payment($1,$2,$3,$4,'2026-01-02','950.00','0.00','debt-overpay-0001','Pago ficticio')", [debt, ids.cash, ids.liability, ids.expense]), /excede el saldo/);
      await asUser(db, ids.approver);
      await db.query('select public.decide_financial_transaction($1,true,$2)', [row.transaction_id, 'Distribución y soporte revisados']);
      assert.equal((await db.query<{ status: string }>('select status from public.debt_payments where id=$1', [payment])).rows[0].status, 'posted');
      await asUser(db, ids.owner);
      await assert.rejects(submit(db, 'orphan-debtpay-0001', lines(), 'debt_payment'), /sin obligación ni distribución/);
      const finalPayment = (await db.query<{ id: string }>("select public.record_debt_payment($1,$2,$3,$4,'2026-01-02','900.00','0.00','debt-settle-0001','Pago final ficticio') id", [debt, ids.cash, ids.liability, ids.expense])).rows[0].id;
      const finalTx = (await db.query<{ transaction_id: string }>('select transaction_id from public.debt_payments where id=$1', [finalPayment])).rows[0].transaction_id;
      await asUser(db, ids.approver);
      await db.query('select public.decide_financial_transaction($1,true,$2)', [finalTx, 'Liquidación revisada y autorizada']);
      assert.equal((await db.query<{ status: string }>('select status from public.debts where id=$1', [debt])).rows[0].status, 'paid');
      assert.equal((await db.query<{ outstanding_principal: string }>('select outstanding_principal::text from public.debt_balances where debt_id=$1', [debt])).rows[0].outstanding_principal, '0.00');
      await asUser(db, ids.owner);
      const reverseLines = (await db.query<{ account_id: string; debit: string; credit: string }>('select account_id,credit::text debit,debit::text credit from public.transaction_entries where transaction_id=$1', [finalTx])).rows;
      const reverseFinal = await submit(db, 'debt-reverse-final-0001', reverseLines, 'reversal', finalTx);
      await asUser(db, ids.approver);
      await db.query('select public.decide_financial_transaction($1,true,$2)', [reverseFinal, 'Reverso de liquidación con revisión']);
      assert.equal((await db.query<{ status: string }>('select status from public.debts where id=$1', [debt])).rows[0].status, 'active');
      assert.equal((await db.query<{ outstanding_principal: string }>('select outstanding_principal::text from public.debt_balances where debt_id=$1', [debt])).rows[0].outstanding_principal, '900.00');
    });

    await t.test('reconciliation snapshots and permission changes retain audit evidence', async () => {
      await asUser(db, ids.owner);
      await db.query("select public.reconcile_account($1,'2026-01-02','-20.10','Extracto ficticio revisado')", [ids.cash]);
      await assert.rejects(db.query('select public.manage_member($1,$2,$3,true,true,$4,$5)', [ids.org, ids.owner, 'admin', [], 'Auto escalamiento']), /autopermiso/);
      const events = await db.query<{ count: number }>('select count(*)::int count from public.audit_events');
      assert.ok(events.rows[0].count > 10);
    });

    await t.test('private Storage policies enforce organization, location and immutable objects', async () => {
      await asUser(db, ids.treasury);
      const document = '50000000-0000-4000-8000-000000000001';
      const ownPath = `${ids.org}/${ids.location}/${document}/support.pdf`;
      const otherPath = `${ids.otherOrg}/${ids.otherLocation}/${document}/support.pdf`;
      await db.query("insert into storage.objects(bucket_id,name) values('financial-supports',$1)", [ownPath]);
      await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('financial-supports',$1)", [otherPath]), /row-level security/);
      await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('financial-supports','invalid/path.pdf')"), /row-level security/);
      await db.query("select public.register_financial_support($1,$2,$3,'Soporte ficticio.pdf','application/pdf',100,$4)", [ids.org, ids.location, ownPath, 'a'.repeat(64)]);
      await asUser(db, ids.outsider);
      assert.equal((await db.query('select * from storage.objects')).rows.length, 0);
      await asUser(db, ids.auditor);
      assert.equal((await db.query('select * from storage.objects')).rows.length, 1);
      await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('financial-supports',$1)", [ownPath.replace('support.pdf', 'second.pdf')]), /row-level security/);
    });

    await t.test('no SECURITY DEFINER function is exposed in public and anonymous cannot execute wrappers', async () => {
      await db.exec('reset role');
      const functions = await db.query('select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname=\'public\' and p.prosecdef');
      assert.deepEqual(functions.rows, []);
      const balance = await db.query('select t.id from public.financial_transactions t left join public.transaction_entries e on e.transaction_id=t.id group by t.id having count(e.id)<2 or sum(e.debit)<>sum(e.credit)');
      assert.deepEqual(balance.rows, []);
    });
    await t.test('payroll costs use approved employer figures and a separate organization-wide permission', async () => {
      await db.exec('reset role');
      await db.query(`
        insert into private.payroll_employees (organization_id, full_name, document_type, document_number,
          department, job_title, hired_on, contract_type, created_by)
        values ($1,'Colaborador ficticio A','CC','901','Operaciones','Operario','2024-01-01','Laboral',$2),
          ($1,'Colaborador ficticio B','CC','902','Operaciones','Operario','2024-01-01','Laboral',$2)
      `, [ids.org, ids.owner]);
      await db.query(`
        insert into private.payroll_periods (organization_id, starts_on, ends_on, basis_days, approved_by, approved_at)
        values ($1,'2025-02-01','2025-02-15',15,$2,now()),($1,'2025-02-16','2025-02-28',15,null,null)
      `, [ids.org, ids.approver]);
      await db.query(`
        with lines as (
          insert into private.payroll_lines (period_id, organization_id, employee_id, employee_name, document_last_four,
            department, position, salary_monthly, paid_days, lunch_cost)
          select p.id,e.organization_id,e.id,e.full_name,right(e.document_number,4),e.department,e.job_title,2000,15,25
          from private.payroll_periods p join private.payroll_employees e using (organization_id)
          where p.organization_id=$1 and p.starts_on between '2025-02-01' and '2025-02-28'
          returning id
        )
        insert into private.payroll_items (line_id,category,code,label,amount,employer_cost)
        select lines.id, item.* from lines cross join (values
          ('earning','base_salary','Salario básico',1000,0),
          ('deduction','unpaid_absence','Ausencias no remuneradas',50,0),
          ('deduction','health_employee','Salud del colaborador',40,0),
          ('obligation','health','Salud',125,85),
          ('earning','commission','Comisión individual de prueba',10,0),
          ('fund','fondetrefil','Fondetrefil',20,0)
        ) item
      `, [ids.org]);
      await db.exec(`insert into public.role_permissions (role_code, permission_code)
        values ('auditor','payroll.costs'),('treasury','payroll.costs') on conflict do nothing`);

      const report = (org = ids.org) => db.query<{ report: Record<string, string>[] }>(
        "select public.payroll_costs($1, '2025-02-01', '2025-02-28') as report", [org],
      );
      await asUser(db, ids.auditor);
      const rows = (await report()).rows[0].report;
      assert.deepEqual(Object.fromEntries(rows.map(row => [row.concept, row.amount])), {
        'Almuerzo': '50.00', 'Ausencias no remuneradas': '-100.00', 'Comisiones': '20.00',
        'Salario básico': '2000.00', 'Salud': '170.00',
      });
      for (const row of rows) {
        assert.deepEqual(Object.keys(row).sort(), ['amount', 'concept', 'department', 'period_end', 'period_start', 'position']);
        assert.equal(row.period_end, '2025-02-15');
        assert.equal(row.department, 'Operaciones');
        assert.equal(row.position, 'Operario');
      }
      await assert.rejects(db.query('select public.payroll_inputs($1)', [ids.org]), /permiso de Nómina/);
      await assert.rejects(report(ids.otherOrg), /permiso de Nómina/);
      await asUser(db, ids.treasury);
      await assert.rejects(report(), /permiso de Nómina/);
      await asUser(db, ids.owner, 'authenticated', 'aal1');
      await assert.rejects(report(), /permiso de Nómina/);
      await asUser(db, null, 'anon');
      await assert.rejects(report(), /permission denied/);
    });
  } finally { await db.close(); }
});
