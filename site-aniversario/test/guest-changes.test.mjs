import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { registerConfirmedGuests } from '../lib/confirmed-guests.mjs';
import { expandCompanions } from '../lib/companions.mjs';
import { registerPartyUpdate, attendanceRows, classifyPeople, partyPlan, partyLinks } from '../lib/party-update.mjs';
import { registerGuestChanges, guestChangesId } from '../lib/guest-changes.mjs';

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
    assert.equal(partyPlan(db, people).children.length, 13);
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
