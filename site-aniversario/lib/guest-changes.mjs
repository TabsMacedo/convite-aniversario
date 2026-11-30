import { createHash, randomBytes } from 'node:crypto';
import { expandCompanions } from './companions.mjs';

export const guestChangesId = 'guest-removals-and-additions-2026-11-30-v1';
const normalize = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLocaleLowerCase('pt-BR').trim().replace(/\s+/gu, ' ');
const matches = (name, aliases) => aliases.some((alias) => normalize(name) === normalize(alias) || normalize(name).startsWith(normalize(alias) + ' '));
const personKey = (row) => row.id.startsWith('companion:') ? 'companion:' + row.parent_id + ':' + normalize(row.name) : row.id;

// Pedido posterior: remove somente os dois registros manuais identificados, não homônimos.
export function registerGuestChanges(db) {
  if (db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(guestChangesId)) return;
  const now = new Date().toISOString();
  const issues = [], removed = [], added = [], reused = [];
  const people = () => expandCompanions(db.prepare('SELECT * FROM responses').all(),
    db.prepare('SELECT * FROM companion_overrides').all(), db.prepare('SELECT * FROM organizer_companion_links').all());
  const insert = db.prepare('INSERT INTO responses (id, edit_hash, name, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');

  function findPerson(name, aliases, parentId) {
    const all = people();
    const family = parentId ? all.filter((row) => row.parent_id === parentId && matches(row.name, aliases)) : [];
    const candidates = family.length ? family : all.filter((row) => matches(row.name, aliases));
    if (candidates.length > 1) {
      issues.push('Conferir ' + name + ': mais de um cadastro possível; nenhuma pessoa adicional foi criada.');
      return { ambiguous: true };
    }
    return { row: candidates[0] };
  }

  function ensurePerson(id, name, aliases, note, { parentId, confirmExisting = false } = {}) {
    const found = findPerson(name, aliases, parentId);
    if (found.ambiguous) return;
    let row = found.row;
    if (row && parentId && row.parent_id && row.parent_id !== parentId) {
      issues.push(name + ' aparece em outra família; conferir o vínculo antes de alterar ou duplicar.');
      return;
    }
    if (!row) {
      const editHash = createHash('sha256').update(randomBytes(32)).digest('hex');
      insert.run(id, editHash, name, 'yes', note, now, now);
      row = { id, name, status: 'yes', note };
      added.push(id);
    } else {
      reused.push(row.id);
      if (confirmExisting && row.id.startsWith('companion:') && row.status !== 'yes') {
        issues.push(name + ' está como acompanhante em um grupo sem confirmação; conferir a presença individual.');
      } else if (confirmExisting && !row.id.startsWith('companion:')) {
        db.prepare("UPDATE responses SET status = 'yes', updated_at = ? WHERE id = ?").run(now, row.id);
        db.prepare('DELETE FROM organizer_attendance_pending WHERE response_id = ?').run(row.id);
      }
    }
    if (parentId && !row.id.startsWith('companion:')) {
      const existingLink = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(row.id);
      if (existingLink && existingLink.parent_id !== parentId) {
        issues.push(name + ' já possui outro responsável; conferir antes de alterar o vínculo.');
        return row;
      }
      db.prepare('INSERT INTO organizer_companion_links VALUES (?, ?, ?) ON CONFLICT(child_id) DO NOTHING')
        .run(parentId, row.id, name === 'Ana' ? 'partner' : 'relative');
    }
    return row;
  }

  function classify(row, gender, relationship) {
    if (!row) return;
    db.prepare("INSERT INTO souvenir_details VALUES (?, ?, 'unknown', 0, ?) ON CONFLICT(person_key) DO UPDATE SET gender = CASE WHEN souvenir_details.gender = 'unknown' THEN excluded.gender ELSE souvenir_details.gender END, note = CASE WHEN instr(souvenir_details.note, excluded.note) > 0 THEN souvenir_details.note WHEN souvenir_details.note = '' THEN excluded.note ELSE souvenir_details.note || char(10) || excluded.note END")
      .run(personKey(row), gender, relationship);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS organizer_removed_responses (id TEXT PRIMARY KEY, data TEXT NOT NULL, removed_at TEXT NOT NULL) STRICT');
    for (const id of ['family-organizer-pending-banu', 'family-organizer-pending-vinicius']) {
      const row = db.prepare('SELECT * FROM responses WHERE id = ?').get(id);
      if (!row) continue;
      const companions = db.prepare('SELECT * FROM companion_overrides WHERE response_id = ?').get(id);
      const links = db.prepare('SELECT * FROM organizer_companion_links WHERE parent_id = ? OR child_id = ?').all(id, id);
      const prefix = 'companion:' + id + ':';
      const details = db.prepare('SELECT * FROM souvenir_details WHERE person_key = ? OR substr(person_key, 1, length(?)) = ?').all(id, prefix, prefix);
      db.prepare('INSERT INTO organizer_removed_responses VALUES (?, ?, ?)').run(id, JSON.stringify({ response: row, companions, links, details }), now);
      db.prepare('DELETE FROM companion_overrides WHERE response_id = ?').run(id);
      db.prepare('DELETE FROM organizer_companion_links WHERE parent_id = ? OR child_id = ?').run(id, id);
      db.prepare('DELETE FROM souvenir_details WHERE person_key = ? OR substr(person_key, 1, length(?)) = ?').run(id, prefix, prefix);
      db.prepare('DELETE FROM organizer_attendance_pending WHERE response_id = ?').run(id);
      db.prepare('DELETE FROM responses WHERE id = ?').run(id);
      removed.push(id);
    }

    const saboya = ensurePerson('family-organizer-saboya', 'Saboya', ['Saboya'], 'Amiga da Tábata. Presença confirmada pela Tábata em 30/11/2026.', { confirmExisting: true });
    classify(saboya, 'female', 'Amiga da Tábata.');

    const maicon = ensurePerson('family-organizer-maicon', 'Maicon Rodrigues', ['Maicon'], 'Presença confirmada pela Tábata; nome completo informado em 30/11/2026.');
    if (maicon) {
      if (maicon.id.startsWith('companion:')) {
        issues.push('Maicon já está como acompanhante; conferir o nome completo e o grupo de Ana e Zilda.');
      } else {
        db.prepare('UPDATE responses SET name = ?, updated_at = ? WHERE id = ?').run('Maicon Rodrigues', now, maicon.id);
        classify(maicon, 'male', 'Maicon Rodrigues; namorado da Ana e filho da Zilda.');
        const ana = ensurePerson('family-organizer-maicon-ana', 'Ana', ['Ana'], 'Namorada do Maicon Rodrigues. Presença confirmada pela Tábata.', { parentId: maicon.id });
        classify(ana, 'female', 'Namorada do Maicon Rodrigues.');
      }
    }

    const zilda = ensurePerson('family-organizer-zilda', 'Zilda', ['Zilda'], 'Mãe do Maicon Rodrigues. Presença confirmada pela Tábata em 30/11/2026.',
      { parentId: maicon && !maicon.id.startsWith('companion:') ? maicon.id : undefined, confirmExisting: true });
    classify(zilda, 'female', 'Mãe do Maicon Rodrigues.');
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)').run(guestChangesId, JSON.stringify({ removed, added, reused, issues }), now);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
