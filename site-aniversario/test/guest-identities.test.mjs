import test from 'node:test';
import assert from 'node:assert/strict';
import { uniqueMariaRoberta } from '../lib/guest-identities.mjs';
import { peopleSummary } from '../lib/companions.mjs';
import { createGuestDocx } from '../lib/docx.mjs';

const person = (id, name, extra = {}) => ({ id, name, status: 'yes', note: '', updated_at: '2026-11-30T12:00:00Z', ...extra });
const souvenir = (key, gender = 'unknown') => ({ person_key: key, gender, age_band: 'unknown', is_child: false, child_mentioned: false, note: '', eligibility: gender === 'female' ? 'yes' : 'unknown' });

test('Maria Roberta conta uma vez no painel, nos totais e no DOCX, preservando os recados', () => {
  const people = [
    person('family-organizer-maria-roberta', 'Maria Roberta', { note: 'Incluída pela Tábata.', souvenir: souvenir('family-organizer-maria-roberta', 'female') }),
    person('guest', '  MARIA   ROBERTA ', { note: 'Resposta original.', souvenir: souvenir('guest') }),
    person('gabriel-adult', 'Gabriel'), person('gabriel-child', 'Gabriel'),
  ];
  const snapshot = structuredClone(people);
  const result = uniqueMariaRoberta(people);
  assert.equal(result.length, 3);
  const maria = result.find((row) => row.name === 'Maria Roberta');
  assert.equal(maria.id, 'guest');
  assert.match(maria.note, /Resposta original/);
  assert.match(maria.note, /Incluída pela Tábata/);
  assert.equal(maria.souvenir.gender, 'female');
  assert.equal(maria.souvenir.person_key, 'guest');
  assert.equal(peopleSummary(result).yes, 3);
  assert.equal(result.filter((row) => row.name === 'Gabriel').length, 2);
  const doc = createGuestDocx(result).toString('utf8');
  assert.equal(doc.split('<w:t xml:space="preserve">Maria Roberta</w:t>').length - 1, 1);
  assert.deepEqual(people, snapshot);
});

test('preserva o sobrenome e a resposta mais recente do convidado, sem priorizar uma inclusão manual antiga', () => {
  const result = uniqueMariaRoberta([
    person('family-organizer-maria-roberta', 'Maria Roberta', { updated_at: '2026-11-30T23:00:00Z' }),
    person('old-guest', 'Maria Roberta Silva', { status: 'yes', updated_at: '2026-11-20T12:00:00Z' }),
    person('current-guest', 'Maria Roberta Silva', { status: 'no', updated_at: '2026-11-25T12:00:00Z' }),
    person('other-maria', 'Maria'), person('roberta', 'Roberta'),
  ]);
  const maria = result.find((row) => row.id === 'current-guest');
  assert.equal(maria.name, 'Maria Roberta Silva');
  assert.equal(maria.status, 'no');
  assert.equal(maria.merged_records.length, 3);
  assert.equal(result.length, 3);
});

test('preserva acompanhantes e a chave da classificação quando o cadastro duplicado é o responsável', () => {
  const result = uniqueMariaRoberta([
    person('guest', 'Maria Roberta', { group_size: 1, additional_companions: [], registered_companions: [], souvenir: souvenir('guest') }),
    person('family-organizer-maria-roberta', 'Maria Roberta', { group_size: 2, additional_companions: ['Filha'], registered_companions: [], souvenir: souvenir('family-organizer-maria-roberta') }),
    person('companion:family-organizer-maria-roberta:1', 'Filha', { parent_id: 'family-organizer-maria-roberta', souvenir: souvenir('companion:family-organizer-maria-roberta:filha', 'female') }),
  ]);
  assert.equal(result.length, 2);
  assert.equal(result.find((row) => row.id === 'guest').group_size, 2);
  const daughter = result.find((row) => row.name === 'Filha');
  assert.equal(daughter.parent_id, 'guest');
  assert.equal(daughter.souvenir.person_key, 'companion:family-organizer-maria-roberta:filha');
});

test('retira também a contagem adicional de Maria Roberta quando repetida como acompanhante', () => {
  const result = uniqueMariaRoberta([
    person('guest', 'Maria Roberta'),
    person('host', 'Outra pessoa', { group_size: 2, additional_companions: ['Maria Roberta'], registered_companions: [] }),
    person('companion:host:1', 'Maria Roberta', { parent_id: 'host' }),
  ]);
  assert.equal(result.length, 2);
  const host = result.find((row) => row.id === 'host');
  assert.equal(host.group_size, 1);
  assert.deepEqual(host.additional_companions, []);
  assert.equal(peopleSummary(result).total, 2);
});

test('uma única Maria Roberta mantém os dados e nenhum outro nome é unificado', () => {
  const people = [person('maria', 'Maria Roberta'), person('a', 'Gabriel'), person('b', 'Gabriel')];
  assert.equal(uniqueMariaRoberta(people), people);
});
