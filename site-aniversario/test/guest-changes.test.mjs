import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { registerConfirmedGuests } from '../lib/confirmed-guests.mjs';
import { expandCompanions } from '../lib/companions.mjs';
import { registerPartyUpdate, attendanceRows, classifyPeople, partyPlan, partyLinks, updateSouvenir } from '../lib/party-update.mjs';
import { registerGuestChanges, guestChangesId, registerAolibamaGroup } from '../lib/guest-changes.mjs';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE responses (id TEXT PRIMARY KEY, edit_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT; CREATE TABLE companion_overrides (response_id TEXT PRIMARY KEY REFERENCES responses(id), companions TEXT NOT NULL, note_snapshot TEXT NOT NULL) STRICT;');
  return db;
}
function add(db, id, name, status = 'yes', note = '') {
  db.prepare('INSERT INTO responses VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'hash-' + id, name, status, note, '2026-11-18', '2026-11-18');
}
function initial(db) { registerConfirmedGuests(db); registerPartyUpdate(db); }
function list(db) {
  return classifyPeople(db, expandCompanions(attendanceRows(db, db.prepare('SELECT * FROM responses').all()),
    db.prepare('SELECT * FROM companion_overrides').all(), partyLinks(db)));
}

test('remove os dois registros indicados e inclui Saboya e Zilda confirmadas sem duplicar Maicon e Ana', () => {
  const db = database();
  try {
    initial(db);
    const before = list(db);
    const maicon = before.find((row) => row.name === 'Maicon');
    const ana = before.find((row) => row.parent_id === maicon.id && row.name === 'Ana');
    registerGuestChanges(db);
    const people = list(db);
    for (const id of ['family-organizer-pending-banu', 'family-organizer-pending-vinicius']) {
      assert.equal(people.some((row) => row.id === id), false);
      assert.equal(db.prepare('SELECT response_id FROM organizer_attendance_pending WHERE response_id = ?').get(id), undefined);
      assert.ok(db.prepare('SELECT data FROM organizer_removed_responses WHERE id = ?').get(id));
    }
    assert.equal(people.length, before.length);
    assert.equal(people.filter((row) => row.name.startsWith('Maicon')).length, 1);
    assert.equal(people.find((row) => row.id === maicon.id).name, 'Maicon Rodrigues');
    assert.equal(people.find((row) => row.id === maicon.id).note, maicon.note);
    assert.equal(people.find((row) => row.id === ana.id).name, 'Ana');
    assert.match(people.find((row) => row.id === ana.id).souvenir.note, /Namorada do Maicon Rodrigues/);
    const zilda = people.find((row) => row.name === 'Zilda');
    assert.equal(zilda.parent_id, maicon.id);
    assert.match(zilda.souvenir.note, /Mãe do Maicon Rodrigues/);
    for (const name of ['Saboya', 'Zilda']) assert.equal(people.find((row) => row.name === name).status, 'yes');
    assert.equal(people.find((row) => row.id === maicon.id).group_size, 3);
    assert.equal(partyPlan(db, people).children.length, 12);
  } finally { db.close(); }
});

test('reiniciar não recria excluídos nem sobrescreve nomes, recados ou respostas posteriores', () => {
  const db = database();
  try {
    initial(db); registerGuestChanges(db);
    db.prepare("UPDATE responses SET name = 'Saboya atualizado', status = 'no', note = 'Resposta posterior.' WHERE id = 'family-organizer-saboya'").run();
    const before = list(db);
    initial(db); registerGuestChanges(db);
    assert.deepEqual(list(db), before);
    assert.equal(db.prepare('SELECT count(*) AS n FROM organizer_party_plan WHERE id = ?').get(guestChangesId).n, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM organizer_removed_responses').get().n, 2);
  } finally { db.close(); }
});

test('a exclusão preserva os cadastros separados de Manoela e Vinícius e aproveita nomes completos', () => {
  const db = database();
  try {
    initial(db);
    add(db, 'real-manoela', 'Manoela Gianini', 'yes', 'Meu recado.');
    add(db, 'real-vinicius', 'Vinícius', 'no', 'Não poderei ir.');
    registerGuestChanges(db);
    const people = list(db);
    assert.equal(people.find((row) => row.id === 'real-manoela').note, 'Meu recado.');
    assert.equal(people.find((row) => row.id === 'real-vinicius').status, 'no');
    assert.equal(people.filter((row) => row.name === 'Manoela Gianini').length, 1);
    assert.equal(people.filter((row) => row.name === 'Vinícius').length, 1);
  } finally { db.close(); }
});

test('reutiliza pessoas cadastradas e preserva a resposta posterior de Maicon e Ana', () => {
  const db = database();
  try {
    add(db, 'maicon', 'Maicon Rodrigues', 'yes', 'Recado original.');
    add(db, 'ana', 'Ana', 'yes', 'Recado da Ana.');
    add(db, 'saboya', 'Saboya', 'maybe', 'Recado da Saboya.');
    add(db, 'zilda', 'Zilda', 'maybe', 'Recado da Zilda.');
    initial(db);
    db.prepare("UPDATE responses SET status = 'no' WHERE id IN ('maicon', 'ana')").run();
    registerGuestChanges(db);
    const people = list(db);
    for (const id of ['maicon', 'ana']) assert.equal(people.find((row) => row.id === id).status, 'no');
    for (const id of ['saboya', 'zilda']) assert.equal(people.find((row) => row.id === id).status, 'yes');
    assert.equal(people.filter((row) => row.name === 'Ana').length, 1);
    assert.equal(people.filter((row) => row.name === 'Zilda').length, 1);
    assert.equal(people.find((row) => row.id === 'ana').parent_id, 'maicon');
    assert.equal(people.find((row) => row.id === 'zilda').parent_id, 'maicon');
    assert.equal(people.find((row) => row.id === 'ana').note, 'Recado da Ana.');
    assert.equal(people.find((row) => row.id === 'saboya').note, 'Recado da Saboya.');
  } finally { db.close(); }
});

test('Maicons ambíguos ficam para conferência, sem criar um terceiro nem bloquear Saboya e Zilda', () => {
  const db = database();
  try {
    add(db, 'm1', 'Maicon Silva', 'no');
    add(db, 'm2', 'Maicon Rodrigues', 'maybe');
    initial(db); registerGuestChanges(db);
    const people = list(db);
    assert.equal(people.filter((row) => row.name.startsWith('Maicon')).length, 2);
    assert.equal(people.find((row) => row.id === 'm1').status, 'no');
    assert.equal(people.find((row) => row.name === 'Saboya').status, 'yes');
    assert.equal(people.find((row) => row.name === 'Zilda').status, 'yes');
    assert.ok(partyPlan(db, people).issues.some((issue) => issue.includes('Conferir Maicon Rodrigues')));
  } finally { db.close(); }
});

test('falha de gravação reverte também as exclusões, sem deixar migração parcial', () => {
  const db = database();
  try {
    initial(db);
    add(db, 'family-organizer-saboya', 'Outra pessoa');
    const before = list(db);
    assert.throws(() => registerGuestChanges(db), /UNIQUE constraint/);
    assert.deepEqual(list(db), before);
    assert.equal(db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(guestChangesId), undefined);
  } finally { db.close(); }
});

test('corrige o terceiro filho sem nome de Jaqueline em bancos antigos, preservando Gabriel e Guilherme', () => {
  const db = database();
  try {
    add(db, 'jaqueline', 'Jaqueline', 'yes', 'Recado original.');
    initial(db);
    const before = list(db);
    const children = before.filter((row) => row.parent_id === 'jaqueline');
    assert.deepEqual(children.map((row) => row.name).sort(), ['Gabriel', 'Guilherme']);
    const third = 'Terceira criança da Jaqueline (nome a confirmar)';
    const key = 'companion:jaqueline:' + third.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLocaleLowerCase('pt-BR');
    db.prepare('DELETE FROM organizer_party_plan WHERE id = ?').run('jaqueline-two-children-2026-11-30-v1');
    db.prepare('UPDATE companion_overrides SET companions = ? WHERE response_id = ?')
      .run(JSON.stringify(['Guilherme', 'Gabriel', third, 'Esposo']), 'jaqueline');
    db.prepare("INSERT INTO souvenir_details VALUES (?, 'unknown', 'under_12', 1, '')").run(key);
    db.prepare("UPDATE responses SET note = 'Recado posterior.' WHERE id = 'jaqueline'").run();
    const previousCount = partyPlan(db, list(db)).totals.confirmed_children;
    registerPartyUpdate(db);
    const people = list(db);
    assert.deepEqual(people.filter((row) => row.parent_id === 'jaqueline').map((row) => row.name).sort(), ['Esposo', 'Gabriel', 'Guilherme']);
    assert.equal(people.filter((row) => row.name === 'Gabriel').length, 2);
    assert.equal(people.find((row) => row.id === 'jaqueline').note, 'Recado posterior.');
    assert.equal(people.find((row) => row.id === 'jaqueline').needs_review, true);
    assert.equal(db.prepare('SELECT person_key FROM souvenir_details WHERE person_key = ?').get(key), undefined);
    const plan = partyPlan(db, people);
    assert.equal(plan.children.length, 12);
    assert.equal(plan.children.filter((row) => row.family === 'Jaqueline').length, 2);
    assert.equal(plan.totals.confirmed_children, previousCount - 1);
    assert.equal(plan.children.some((row) => row.name === third), false);
    registerPartyUpdate(db);
    assert.deepEqual(list(db), people);
  } finally { db.close(); }
});

test('retira também o terceiro rótulo genérico produzido pelo recado antigo de três filhos', () => {
  const db = database();
  try {
    add(db, 'jaqueline', 'Jaqueline', 'yes', 'Vou com meus três filhos.');
    initial(db);
    assert.deepEqual(list(db).filter((row) => row.parent_id === 'jaqueline').map((row) => row.name).sort(), ['Gabriel', 'Guilherme']);
    assert.equal(partyPlan(db, list(db)).children.length, 12);
  } finally { db.close(); }
});

test('Maria Roberta é uma identidade única mesmo após novas respostas e reinícios', () => {
  const db = database();
  try {
    initial(db);
    const original = list(db).find((row) => row.name === 'Maria Roberta');
    const initialCount = list(db).length;
    add(db, 'maria-original', 'Maria Roberta', 'yes', 'Recado da convidada.');
    const before = list(db);
    assert.equal(before.filter((row) => row.name === 'Maria Roberta').length, 1);
    assert.equal(before.length, initialCount);
    assert.equal(partyPlan(db, before).duplicates.some((row) => row.name === 'Maria Roberta'), false);
    const maria = before.find((row) => row.name === 'Maria Roberta');
    assert.equal(maria.id, 'maria-original');
    assert.equal(updateSouvenir(db, before, { response_id: maria.id, gender: 'female', age_band: 'from_12', is_child: false }).status, 200);
    initial(db);
    assert.equal(list(db).filter((row) => row.name === 'Maria Roberta').length, 1);
    assert.equal(list(db).find((row) => row.id === maria.id).souvenir.age_band, 'from_12');
    assert.equal(db.prepare('SELECT count(*) AS n FROM responses WHERE id IN (?, ?)').get(original.id, maria.id).n, 2);
  } finally { db.close(); }
});

test('Aolibama e seus três acompanhantes são quatro confirmados, com Matheus identificado como namorado', () => {
  const db = database();
  try {
    initial(db); registerGuestChanges(db);
    registerAolibamaGroup(db);
    const people = list(db);
    const owner = people.find((row) => row.name === 'Aolibama');
    const group = people.filter((row) => row.id === owner.id || row.parent_id === owner.id);
    assert.deepEqual(group.map((row) => row.name).sort(), ['Aolibama', 'Joice Cristo', 'Matheus', 'Tarsis Cristo']);
    assert.equal(owner.group_size, 4);
    for (const row of group) {
      assert.equal(row.status, 'yes');
      assert.equal(row.souvenir.age_band, 'unknown');
      assert.equal(row.souvenir.is_child, false);
    }
    assert.match(group.find((row) => row.name === 'Matheus').souvenir.note, /Namorado da Aolibama/);
    assert.equal(partyPlan(db, people).children.length, 12);
    registerAolibamaGroup(db);
    assert.deepEqual(list(db), people);
  } finally { db.close(); }
});

test('aproveita respostas e acompanhantes existentes sem duplicar o namorado nem confundir Joice com Joyce', () => {
  const db = database();
  try {
    add(db, 'aolibama', 'Aolibama', 'maybe', 'Vou com meu namorado.');
    add(db, 'matheus', 'Matheus', 'maybe', 'Recado do Matheus.');
    add(db, 'joice', 'Joice Cristo', 'maybe', 'Recado da Joice.');
    add(db, 'other-joyce', 'Joyce', 'no', 'Outra convidada.');
    initial(db); registerGuestChanges(db);
    registerAolibamaGroup(db);
    const people = list(db);
    const owner = people.find((row) => row.id === 'aolibama');
    assert.equal(owner.note, 'Vou com meu namorado.');
    assert.equal(owner.group_size, 4);
    assert.deepEqual(people.filter((row) => row.parent_id === owner.id).map((row) => row.name).sort(), ['Joice Cristo', 'Matheus', 'Tarsis Cristo']);
    for (const [id, note] of [['matheus', 'Recado do Matheus.'], ['joice', 'Recado da Joice.']]) {
      const row = people.find((row) => row.id === id);
      assert.equal(row.status, 'yes');
      assert.equal(row.note, note);
    }
    assert.equal(people.find((row) => row.id === 'other-joyce').status, 'no');
    db.prepare("UPDATE responses SET status = 'no', note = 'Resposta posterior.' WHERE id = 'aolibama'").run();
    const after = list(db);
    registerAolibamaGroup(db);
    assert.deepEqual(list(db), after);
  } finally { db.close(); }
});

test('homônimos do Matheus ficam para conferência sem escolher um deles nem criar outro cadastro', () => {
  const db = database();
  try {
    add(db, 'aolibama', 'Aolibama', 'maybe', 'Meu recado.');
    add(db, 'm1', 'Matheus Silva', 'no');
    add(db, 'm2', 'Matheus Souza', 'maybe');
    initial(db); registerAolibamaGroup(db);
    const people = list(db);
    assert.equal(people.filter((row) => row.name.startsWith('Matheus')).length, 2);
    assert.equal(people.find((row) => row.id === 'm1').status, 'no');
    assert.equal(people.find((row) => row.id === 'm2').status, 'maybe');
    assert.ok(partyPlan(db, people).issues.some((issue) => issue.includes('Conferir Matheus no grupo de Aolibama')));
  } finally { db.close(); }
});
