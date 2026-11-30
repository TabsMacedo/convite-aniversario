import { createHash, randomBytes } from 'node:crypto';
import { expandCompanions } from './companions.mjs';

export const guestChangesId = 'guest-removals-and-additions-2026-11-30-v1';
export const aolibamaGroupId = 'aolibama-four-guests-2026-11-30-v1';
const normalize = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLocaleLowerCase('pt-BR').trim().replace(/\s+/gu, ' ');
const matches = (name, aliases) => aliases.some((alias) => normalize(name) === normalize(alias) || normalize(name).startsWith(normalize(alias) + ' '));
const personKey = (row) => row.id.startsWith('companion:') ? 'companion:' + row.parent_id + ':' + normalize(row.name) : row.id;

export function registerAolibamaGroup(db) {
  if (db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(aolibamaGroupId)) return;
  const now = new Date().toISOString();
  const issues = [];
  const rows = db.prepare('SELECT * FROM responses').all();
  const owners = rows.filter((row) => matches(row.name, ['Aolibama']));
  const expanded = expandCompanions(rows, db.prepare('SELECT * FROM companion_overrides').all(), db.prepare('SELECT * FROM organizer_companion_links').all());
  const mentions = expanded.filter((row) => matches(row.name, ['Aolibama']));
  if (owners.length > 1 || !owners.length && mentions.length) {
    issues.push('Conferir o cadastro de Aolibama antes de registrar seu grupo de quatro pessoas; nenhuma cópia criada.');
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)').run(aolibamaGroupId, JSON.stringify({ issues }), now);
    return;
  }
  const insert = db.prepare("INSERT INTO responses (id, edit_hash, name, status, note, created_at, updated_at) VALUES (?, ?, ?, 'yes', ?, ?, ?)");
  const confirm = (id) => {
    db.prepare("UPDATE responses SET status = 'yes', updated_at = ? WHERE id = ?").run(now, id);
    db.prepare('DELETE FROM organizer_attendance_pending WHERE response_id = ?').run(id);
  };
  const detail = (key, gender, note) => db.prepare("INSERT INTO souvenir_details VALUES (?, ?, 'unknown', 0, ?) ON CONFLICT(person_key) DO UPDATE SET gender = CASE WHEN souvenir_details.gender = 'unknown' THEN excluded.gender ELSE souvenir_details.gender END, note = CASE WHEN instr(souvenir_details.note, excluded.note) > 0 THEN souvenir_details.note WHEN souvenir_details.note = '' THEN excluded.note ELSE souvenir_details.note || char(10) || excluded.note END").run(key, gender, note);
  db.exec('BEGIN IMMEDIATE');
  try {
    let owner = owners[0];
    if (!owner) {
      owner = { id: 'family-organizer-aolibama', name: 'Aolibama', note: 'Presença de quatro pessoas confirmada pela Tábata em 30/11/2026: Aolibama, seu namorado Matheus, Joice Cristo e Tarsis Cristo.' };
      insert.run(owner.id, createHash('sha256').update(randomBytes(32)).digest('hex'), owner.name, owner.note, now, now);
    }
    confirm(owner.id);
    detail(owner.id, 'female', 'Grupo confirmado pela Tábata: Aolibama, Matheus, Joice Cristo e Tarsis Cristo.');
    const previousOverride = db.prepare('SELECT * FROM companion_overrides WHERE response_id = ?').get(owner.id);
    const previousLinks = db.prepare('SELECT * FROM organizer_companion_links WHERE parent_id = ?').all(owner.id);
    const additional = [], registered = [], members = [];
    for (const [name, kind, gender] of [['Matheus', 'partner', 'male'], ['Joice Cristo', 'relative', 'unknown'], ['Tarsis Cristo', 'relative', 'unknown']]) {
      const family = expanded.filter((row) => row.parent_id === owner.id && matches(row.name, [name]));
      const existing = rows.filter((row) => row.id !== owner.id && matches(row.name, [name]));
      if (existing.length > 1 || !existing.length && family.length > 1) {
        issues.push('Conferir ' + name + ' no grupo de Aolibama: mais de um cadastro possível; nenhuma cópia criada.');
        continue;
      }
      const person = existing[0] || family[0];
      const note = name === 'Matheus' ? 'Namorado da Aolibama. Presença confirmada pela Tábata.' : 'Acompanha Aolibama. Presença confirmada pela Tábata.';
      if (person && !person.id.startsWith('companion:')) {
        const link = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(person.id);
        if (link && link.parent_id !== owner.id || person.parent_id && person.parent_id !== owner.id) {
          issues.push(name + ' já consta em outro grupo; conferir o vínculo antes de duplicar ou transferir.');
          continue;
        }
        confirm(person.id);
        db.prepare('INSERT INTO organizer_companion_links VALUES (?, ?, ?) ON CONFLICT(child_id) DO NOTHING').run(owner.id, person.id, kind);
        registered.push(person.id);
        detail(person.id, gender, note);
        members.push({ id: person.id, name: person.name });
      } else {
        const actualName = person?.name || name;
        additional.push(actualName);
        const key = 'companion:' + owner.id + ':' + normalize(actualName);
        detail(key, gender, note);
        members.push({ person_key: key, name: actualName });
      }
    }
    // Substitui os acompanhantes antigos pelo grupo explicitamente informado de quatro pessoas.
    if (!issues.length) {
      for (const link of previousLinks) {
        if (!registered.includes(link.child_id)) db.prepare('DELETE FROM organizer_companion_links WHERE child_id = ? AND parent_id = ?').run(link.child_id, owner.id);
      }
    } else if (previousOverride) {
      const registeredNames = members.filter((row) => row.id).map((row) => normalize(row.name));
      for (const name of JSON.parse(previousOverride.companions)) {
        if (!additional.some((current) => normalize(current) === normalize(name)) && !registeredNames.includes(normalize(name))) additional.push(name);
      }
    }
    db.prepare('INSERT INTO companion_overrides VALUES (?, ?, ?) ON CONFLICT(response_id) DO UPDATE SET companions = excluded.companions, note_snapshot = excluded.note_snapshot')
      .run(owner.id, JSON.stringify(additional), owner.note);
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)')
      .run(aolibamaGroupId, JSON.stringify({ parent_id: owner.id, members, previous_override: previousOverride, previous_links: previousLinks, issues }), now);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

// Jaqueline tem dois filhos: Gabriel e Guilherme. Retira o terceiro rótulo sem nome.
export function registerJaquelineChildren(db) {
  const correction = 'jaqueline-two-children-2026-11-30-v1';
  if (db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(correction)) return;
  const saved = db.prepare('SELECT data FROM organizer_party_plan WHERE id = ?').get('party-guests-2026-11-18-v1');
  const parentId = saved && JSON.parse(saved.data).outcomes.find((row) => row.key === 'jaqueline')?.parent_id;
  const parent = parentId && db.prepare('SELECT id, note FROM responses WHERE id = ?').get(parentId);
  if (!parent) return;
  const override = db.prepare('SELECT * FROM companion_overrides WHERE response_id = ?').get(parent.id);
  if (!override) return;
  const names = JSON.parse(override.companions);
  const removed = names.filter((name) => /^terceira crianca da jaqueline\b/u.test(normalize(name)) ||
    /^(?:filho\(a\) ou crianca|filh[oa]|crianca)\s+\d+(?:\s+de\s+.+)?$/u.test(normalize(name)));
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE companion_overrides SET companions = ? WHERE response_id = ?')
      .run(JSON.stringify(names.filter((name) => !removed.includes(name))), parent.id);
    const details = [];
    for (const name of removed) {
      const key = 'companion:' + parent.id + ':' + normalize(name);
      const detail = db.prepare('SELECT * FROM souvenir_details WHERE person_key = ?').get(key);
      if (detail) details.push(detail);
      db.prepare('DELETE FROM souvenir_details WHERE person_key = ?').run(key);
    }
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)')
      .run(correction, JSON.stringify({ parent_id: parent.id, removed, previous_override: override, details }), new Date().toISOString());
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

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
