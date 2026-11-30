import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createApp } from '../server.mjs';
import { registerConfirmedGuests } from '../lib/confirmed-guests.mjs';
import { expandCompanions, peopleSummary } from '../lib/companions.mjs';
import { registerPartyUpdate, attendanceRows, classifyPeople, partyPlan, partyLinks, release, updateSouvenir, duplicateNames } from '../lib/party-update.mjs';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE responses (id TEXT PRIMARY KEY, edit_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT; CREATE TABLE companion_overrides (response_id TEXT PRIMARY KEY, companions TEXT NOT NULL, note_snapshot TEXT NOT NULL) STRICT;');
  return db;
}
function add(db, id, name, status = 'yes', note = '') {
  db.prepare('INSERT INTO responses VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'hash-' + id, name, status, note, '2026-11-01', '2026-11-01');
}
function list(db) {
  return classifyPeople(db, expandCompanions(attendanceRows(db, db.prepare('SELECT * FROM responses').all()), db.prepare('SELECT * FROM companion_overrides').all(), partyLinks(db)));
}
test('atualização aplica as 18 presenças, separa não confirmados e preserva os dados em reinícios', () => {
  const db = database();
  try {
    registerConfirmedGuests(db);
    registerPartyUpdate(db);
    const before = list(db);
    const totals = peopleSummary(before);
    assert.equal(totals.yes, 26);
    assert.equal(totals.pending, 2);
    assert.equal(totals.maybe, 0);
    assert.equal(totals.total, 28);
    for (const name of ['Manoela Gianini','Vinícius']) assert.equal(before.find((row) => row.name === name).status, 'pending');
    const plan = partyPlan(db, before);
    assert.equal(plan.children.length, 12);
    assert.equal(plan.children.filter((row) => row.status === 'yes').length, 4);
    assert.equal(plan.children.filter((row) => row.family === 'Pâmela').length, 1);
    assert.equal(plan.totals.confirmed_eligible, 14);
    assert.equal(plan.totals.confirmed_pending_classification, 1);
    assert.equal(before.find((row) => row.name === 'Heitor').souvenir.eligibility, 'unknown');
    assert.match(plan.rule, /menos de 12 anos/);
    registerConfirmedGuests(db);
    registerPartyUpdate(db);
    assert.deepEqual(list(db), before);
    db.prepare("UPDATE responses SET status = 'no', note = 'Resposta posterior.' WHERE name = 'William'").run();
    registerPartyUpdate(db);
    assert.equal(list(db).find((row) => row.name === 'William').status, 'no');
    assert.equal(db.prepare('SELECT count(*) AS n FROM organizer_updates WHERE id = ?').get(release).n, 1);
  } finally { db.close(); }
});
test('aproveita sobrenomes, acompanhantes cadastrados e placeholders sem apagar recados nem duplicar crianças', () => {
  const db = database();
  try {
    add(db,'william','William Macedo','maybe','Meu recado original.');
    add(db,'ju','Ju','maybe','Recado da Ju.');
    add(db,'stephanie','Stephanie Silva','yes','Vou com meu esposo, a Laís e mais dois enteados.');
    add(db,'jaqueline','Jaqueline','yes','Vou com meus três filhos.');
    add(db,'vitoria','Vitória Macedo','maybe','Vou com meu marido e duas filhas.');
    add(db,'pamela','Pâmela','yes','Vou com meu filho Henrique.');
    db.prepare('INSERT INTO companion_overrides VALUES (?, ?, ?)').run('stephanie', JSON.stringify(['Esposo','Laís','Enteado 1','Enteado 2']), 'Vou com meu esposo, a Laís e mais dois enteados.');
    registerConfirmedGuests(db);
    registerPartyUpdate(db);
    const people = list(db);
    assert.equal(people.filter((row) => row.name.startsWith('William')).length, 1);
    assert.equal(people.filter((row) => row.name === 'Ju').length, 1);
    assert.equal(people.find((row) => row.id === 'ju').parent_id, 'william');
    assert.equal(people.find((row) => row.id === 'william').status, 'yes');
    assert.equal(people.find((row) => row.id === 'william').note, 'Meu recado original.');
    assert.equal(people.find((row) => row.id === 'ju').note, 'Recado da Ju.');
    assert.deepEqual(people.filter((row) => row.parent_id === 'stephanie').map((row) => row.name), ['Esposo','Laís','Manoel','Enzo']);
    assert.equal(people.filter((row) => row.parent_id === 'jaqueline').length, 2);
    const gabriel = people.find((row) => row.parent_id === 'jaqueline' && row.name === 'Gabriel');
    assert.ok(gabriel);
    assert.notEqual(gabriel.id, 'family-gabriel');
    assert.equal(gabriel.souvenir.age_band, 'unknown');
    assert.equal(people.filter((row) => row.parent_id === 'vitoria').length, 3);
    assert.equal(people.filter((row) => row.name === 'Henrique').length, 1);
    assert.equal(partyPlan(db, people).children.length, 12);
    assert.equal(partyPlan(db, people).children.find((row) => row.name === 'Manoel').age_band,'unknown');
  } finally { db.close(); }
});
test('nomes ambíguos ficam pendentes e uma pessoa já mencionada em outro grupo não é duplicada', () => {
  const db=database();
  try {
    add(db,'v1','Vitória Silva','maybe','Recado 1');
    add(db,'v2','Vitória Souza','no','Recado 2');
    add(db,'outra','Outra pessoa','yes','William vai comigo.');
    registerConfirmedGuests(db);
    registerPartyUpdate(db);
    const people=list(db), plan=partyPlan(db,people);
    assert.equal(people.find((row)=>row.id==='v1').status,'maybe');
    assert.equal(people.find((row)=>row.id==='v2').status,'no');
    assert.ok(!people.some((row)=>row.id==='family-organizer-vitoria'));
    assert.equal(people.filter((row)=>row.name==='William').length,1);
    assert.ok(plan.issues.some((text)=>text.includes('Vitória')));
    assert.ok(plan.issues.some((text)=>text.includes('William')));
  } finally { db.close(); }
});
test('classificação conserva a regra de 12 anos e persiste separadamente da confirmação', () => {
  const db=database();
  try {
    registerConfirmedGuests(db); registerPartyUpdate(db);
    const heitor=list(db).find((row)=>row.name==='Heitor');
    assert.equal(updateSouvenir(db,list(db),{response_id:heitor.id,gender:'male',age_band:'under_12',is_child:true}).status,200);
    assert.equal(list(db).find((row)=>row.id===heitor.id).souvenir.eligibility,'yes');
    assert.equal(partyPlan(db,list(db)).totals.confirmed_pending_classification,0);
    registerPartyUpdate(db);
    assert.equal(list(db).find((row)=>row.id===heitor.id).souvenir.age_band,'under_12');
    updateSouvenir(db,list(db),{response_id:heitor.id,gender:'male',age_band:'from_12',is_child:true});
    assert.equal(list(db).find((row)=>row.id===heitor.id).souvenir.eligibility,'no');
    assert.equal(updateSouvenir(db,list(db),{response_id:heitor.id,gender:'male',age_band:'12',is_child:true}).status,400);
  } finally { db.close(); }
});
test('produção aplica migração antes do health, protege classificações e exporta as crianças no DOCX', async (t) => {
  const qa=resolve('.qa'); await mkdir(qa,{recursive:true});
  const dataDir=await mkdtemp(resolve(qa,'party-test-'));
  const app=await createApp({ dataDir,adminPassword:'senha-apenas-do-teste-2027' });
  await new Promise((done)=>app.server.listen(0,'127.0.0.1',done));
  t.after(async()=>{await app.close(); assert.equal(resolve(dataDir,'..'),qa); await rm(dataDir,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+app.server.address().port;
  const post=(body,headers={})=>({method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  assert.deepEqual(await (await fetch(url+'/api/health')).json(),{status:'ok',release});
  assert.equal((await fetch(url+'/lib/party-update.mjs')).status,404);
  assert.equal((await fetch(url+'/api/admin/responses')).status,401);
  assert.equal((await fetch(url+'/api/admin/souvenir',post({}))).status,401);
  const login=await fetch(url+'/api/admin/login',post({password:'senha-apenas-do-teste-2027'}));
  const headers={Cookie:login.headers.get('set-cookie').split(';')[0]};
  const result=await (await fetch(url+'/api/admin/responses',{headers})).json();
  assert.equal(result.totals.yes,32);
  assert.equal(result.totals.pending || 0,0);
  assert.equal(result.responses.some((row) => row.id === 'family-organizer-pending-banu' || row.id === 'family-organizer-pending-vinicius'),false);
  assert.equal(result.responses.find((row) => row.name === 'Maicon Rodrigues').status,'yes');
  assert.equal(result.responses.find((row) => row.name === 'Saboya').status,'yes');
  assert.equal(result.responses.find((row) => row.name === 'Zilda').status,'yes');
  const aolibama = result.responses.find((row) => row.name === 'Aolibama');
  assert.equal(aolibama.group_size,4);
  assert.equal(result.responses.filter((row) => row.id === aolibama.id || row.parent_id === aolibama.id).length,4);
  assert.equal(result.party.children.length,12);
  const heitor=result.responses.find((row)=>row.name==='Heitor');
  const body={response_id:heitor.id,gender:'male',age_band:'under_12',is_child:true};
  assert.equal((await fetch(url+'/api/admin/souvenir',post(body,{...headers,Origin:'https://outra.example'}))).status,403);
  assert.equal((await fetch(url+'/api/admin/souvenir',post(body,headers))).status,200);
  const updated=await (await fetch(url+'/api/admin/responses',{headers})).json();
  assert.equal(updated.party.totals.confirmed_eligible,18);
  const exported=await fetch(url+'/api/admin/export.docx',{headers});
  const doc=Buffer.from(await exported.arrayBuffer()).toString('utf8');
  assert.ok(doc.includes('menos de 12 anos'));
  assert.ok(!doc.includes('Terceira criança da Jaqueline'));
  assert.ok(doc.includes('Não confirmou: 0'));
  for (const name of ['Saboya', 'Maicon Rodrigues', 'Ana', 'Zilda', 'Aolibama', 'Matheus', 'Joice Cristo', 'Tarsis Cristo']) assert.ok(doc.includes(name));
});

test('painel executa o carregamento inicial e apresenta as classificações sem erro de JavaScript', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const html = await readFile('public/admin.html','utf8');
  const source = await readFile('public/js/admin.js','utf8');
  class Element {
    constructor() { this.children=[]; this.value='all'; this.hidden=false; this.classList={toggle(){}}; this.listeners={}; this.firstChild={}; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children=nodes; }
    addEventListener(name,fn) { this.listeners[name]=fn; }
    setAttribute() {}
    close() { this.open=false; }
    showModal() { this.open=true; }
  }
  const nodes=new Map();
  const document={
    querySelector(selector) {
      assert.ok(html.includes('id="'+selector.slice(1)+'"'), 'Elemento não existe: '+selector);
      if(!nodes.has(selector)) nodes.set(selector,new Element());
      return nodes.get(selector);
    },
    createElement(){return new Element();},
    createDocumentFragment(){return new Element();},
  };
  const result={responses:[{id:'test-heitor',name:'Heitor',status:'yes',note:'',updated_at:'2026-11-18T12:00:00Z',souvenir:{gender:'male',age_band:'unknown',is_child:true,eligibility:'unknown'}}],
    party:{rule:'Meninos até 12 anos, inclusive.',issues:[],totals:{confirmed_eligible:0,confirmed_pending_classification:1,mentioned_children:1},
      children:[{name:'Heitor',family:'William',gender:'male',age_band:'unknown',status:'yes',eligibility:'unknown'}]}};
  runInNewContext(source,{document,fetch:async()=>({ok:true,json:async()=>result}),AbortController,setTimeout,clearTimeout,Intl,Date});
  await new Promise((done)=>setImmediate(done));
  assert.equal(nodes.get('#count-yes').textContent,'1');
  assert.equal(nodes.get('#count-pending').textContent,'0');
  assert.equal(nodes.get('#dashboard').hidden,false);
  const form=nodes.get('#login-form');
  nodes.get('#password').value='senha-de-teste';
  await form.listeners.submit({preventDefault(){}});
  assert.equal(nodes.get('#dashboard').hidden,false);
});

test('mantém nomes existentes de familiares quando o relato usa apelido ou omite nomes, sem criar cópias', () => {
  const db=database();
  try {
    add(db,'william','William','maybe','Vou com minha esposa Juliana e meu filho Heitor.');
    add(db,'vitoria','Vitória','maybe','Vou com Rafael, Alice e Helena.');
    registerConfirmedGuests(db); registerPartyUpdate(db);
    const people=list(db);
    assert.deepEqual(people.filter((row)=>row.parent_id==='william').map((row)=>row.name),['Juliana','Heitor']);
    assert.deepEqual(people.filter((row)=>row.parent_id==='vitoria').map((row)=>row.name),['Rafael','Alice','Helena']);
    const plan=partyPlan(db,people);
    assert.ok(plan.issues.some((issue)=>issue.includes('Juliana')));
    assert.ok(plan.issues.some((issue)=>issue.includes('Vitória')));
    assert.equal(plan.children.length,12);
  } finally {db.close();}
});

test('corrige Banu para Manoela Gianini uma vez, preservando identidade, presença e recado', () => {
  const db = database();
  try {
    registerConfirmedGuests(db); registerPartyUpdate(db);
    const manoela = list(db).find((row) => row.name === 'Manoela Gianini');
    assert.equal(manoela.id, 'family-organizer-pending-banu');
    assert.equal(manoela.status, 'pending');
    assert.match(manoela.note, /Ainda não confirmou/);
    db.prepare('UPDATE responses SET name = ?, note = ? WHERE id = ?').run('Manoela Gianini atualizado', 'Recado posterior.', manoela.id);
    registerPartyUpdate(db);
    assert.equal(list(db).find((row) => row.id === manoela.id).name, 'Manoela Gianini atualizado');
    assert.equal(list(db).find((row) => row.id === manoela.id).note, 'Recado posterior.');
  } finally { db.close(); }
});

test('migra faixas antigas sem presumir que até 12 significa menos de 12 e sem reaplicar presenças', () => {
  const db = database();
  try {
    registerConfirmedGuests(db); registerPartyUpdate(db);
    db.prepare('DELETE FROM organizer_updates WHERE id = ?').run(release);
    const heitor = list(db).find((row) => row.name === 'Heitor');
    db.prepare("UPDATE souvenir_details SET age_band = 'up_to_12' WHERE person_key = ?").run(heitor.souvenir.person_key);
    db.prepare("UPDATE souvenir_details SET age_band = 'over_12' WHERE person_key = 'family-gabriel'").run();
    db.prepare("UPDATE responses SET status = 'no' WHERE name = 'William'").run();
    registerPartyUpdate(db);
    assert.equal(list(db).find((row) => row.id === heitor.id).souvenir.age_band, 'unknown');
    assert.match(list(db).find((row) => row.id === heitor.id).souvenir.note, /incluía 12/);
    assert.equal(list(db).find((row) => row.id === 'family-gabriel').souvenir.age_band, 'from_12');
    assert.equal(list(db).find((row) => row.name === 'William').status, 'no');
    const before = list(db);
    registerPartyUpdate(db);
    assert.deepEqual(list(db), before);
  } finally { db.close(); }
});

test('conta menores de 12 com presença confirmada; separa idade pendente e crianças extras da mesma família', () => {
  const db = database();
  try {
    add(db, 'angelita', 'Angelita');
    registerConfirmedGuests(db); registerPartyUpdate(db);
    const heitor = list(db).find((row) => row.name === 'Heitor');
    updateSouvenir(db, list(db), { response_id: heitor.id, gender: 'male', age_band: 'from_12', is_child: true });
    assert.equal(list(db).find((row) => row.id === heitor.id).souvenir.is_child, false);
    assert.equal(list(db).find((row) => row.id === heitor.id).souvenir.eligibility, 'no');
    let plan = partyPlan(db, list(db));
    assert.equal(plan.totals.mentioned_from_12, 1);
    assert.equal(plan.totals.confirmed_children, 1); // Bebê da Angelita.
    updateSouvenir(db, list(db), { response_id: heitor.id, gender: 'male', age_band: 'under_12', is_child: false });
    plan = partyPlan(db, list(db));
    assert.equal(plan.totals.confirmed_children, 2);
    assert.equal(plan.totals.children_pending_age, 10);
    const owner = db.prepare("SELECT id, note FROM responses WHERE name = 'William'").get();
    const override = db.prepare('SELECT companions FROM companion_overrides WHERE response_id = ?').get(owner.id);
    db.prepare('UPDATE companion_overrides SET companions = ? WHERE response_id = ?')
      .run(JSON.stringify([...JSON.parse(override.companions), 'Outra criança']), owner.id);
    const extra = list(db).find((row) => row.name === 'Outra criança');
    updateSouvenir(db, list(db), { response_id: extra.id, gender: 'unknown', age_band: 'under_12', is_child: true });
    plan = partyPlan(db, list(db));
    assert.equal(plan.totals.confirmed_children, 3);
    assert.equal(plan.children.filter((row) => row.id === extra.id).length, 1);
    assert.equal(plan.children.length, 13);
    db.prepare("UPDATE responses SET status = 'maybe' WHERE id = ?").run(owner.id);
    assert.equal(partyPlan(db, list(db)).totals.confirmed_children, 1);
    assert.equal(updateSouvenir(db, list(db), { response_id: heitor.id, gender: 'male', age_band: 'up_to_12', is_child: true }).status, 400);
  } finally { db.close(); }
});

test('sinaliza nomes repetidos, acentos e apelido corrigido sem unir homônimos nem excluir presenças', () => {
  const people = [
    { id: 'adult', name: 'Gabriel', status: 'yes' },
    { id: 'family', name: 'Jaqueline', status: 'yes' },
    { id: 'child', name: ' GABRIEL ', parent_id: 'family', status: 'yes' },
    { id: 'a', name: 'Laís', status: 'yes' },
    { id: 'b', name: 'Lais', status: 'maybe' },
    { id: 'c', name: 'Manoela Gianini', status: 'pending' },
    { id: 'd', name: 'Manu', status: 'yes' },
  ];
  const snapshot = structuredClone(people);
  const duplicates = duplicateNames(people);
  assert.equal(duplicates.length, 3);
  assert.equal(duplicates[0].people[1].family, 'Jaqueline');
  assert.deepEqual(people, snapshot);
});

test('Gabriel marido e Gabriel priminho são homônimos conferidos; mantém ambos e alerta um terceiro', () => {
  const db = database();
  try {
    add(db, 'jaqueline', 'Jaqueline', 'yes', 'Vou com meus três filhos.');
    registerConfirmedGuests(db); registerPartyUpdate(db);
    const people = list(db);
    const husband = people.find((row) => row.id === 'family-gabriel');
    const cousin = people.find((row) => row.parent_id === 'jaqueline' && row.name === 'Gabriel');
    assert.ok(husband);
    assert.ok(cousin);
    assert.equal(people.filter((row) => row.name === 'Gabriel').length, 2);
    assert.match(husband.souvenir.note, /Marido da Tábata/);
    assert.match(cousin.souvenir.note, /Priminho pequeno/);
    assert.equal(cousin.souvenir.age_band, 'unknown');
    const plan = partyPlan(db, people);
    assert.equal(plan.duplicates.filter((row) => row.name === 'Gabriel').length, 0);
    assert.equal(plan.children.filter((row) => row.name === 'Gabriel').length, 1);
    assert.equal(plan.children.some((row) => row.id === husband.id), false);
    assert.match(plan.children.find((row) => row.id === cousin.id).note, /Priminho pequeno/);
    add(db, 'third-gabriel', 'Gabriel');
    assert.equal(partyPlan(db, list(db)).duplicates.find((row) => row.name === 'Gabriel').people.length, 3);
  } finally { db.close(); }
});
