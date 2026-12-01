const norm = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLocaleLowerCase('pt-BR').trim().replace(/\s+/gu, ' ');
export const coupleCorrectionId = 'wellington-thais-catia-marcio-2026-12-01-v3';
const groups = [
  { name: 'Wellington', owner: (name) => /^wel{1,2}ing?ton(?:\s|$)/u.test(norm(name)), partner: 'Thaís',
    partnerMatch: (name) => /^thais(?:\s|$)/u.test(norm(name)), placeholder: (name) => /^namorad[oa] d[oa] wellington(?:\s|$)/u.test(norm(name)) },
  { name: 'Cátia Queiroz', owner: (name) => /^(?:katia|catia) queiroz(?:\s|,|$)/u.test(norm(name)), partner: 'Márcio Queiroz',
    partnerMatch: (name) => /^marcio queiroz(?:\s|$)/u.test(norm(name)), placeholder: () => false },
];

export function registerCoupleCorrections(db) {
  if (db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(coupleCorrectionId)) return;
  const now = new Date().toISOString(), issues = [], outcomes = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const group of groups) {
      const rows = db.prepare('SELECT * FROM responses').all();
      const owners = rows.filter((row) => group.owner(row.name)).sort((a, b) =>
        Number(a.id.startsWith('family-organizer-')) - Number(b.id.startsWith('family-organizer-')) ||
        b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
      const owner = owners[0];
      if (!owner) { issues.push('Localizar o cadastro de ' + group.name + ' para corrigir seu grupo.'); continue; }
      const ownerIds = new Set(owners.map((row) => row.id));
      const partners = rows.filter((row) => !ownerIds.has(row.id) && group.partnerMatch(row.name));
      const linked = partners.filter((row) => {
        const link = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(row.id);
        return link && ownerIds.has(link.parent_id);
      });
      const candidates = linked.length ? linked : partners;
      if (candidates.length > 1) {
        issues.push('Conferir qual cadastro de ' + group.partner + ' pertence ao grupo de ' + group.name + '; nenhuma pessoa excluída desse grupo.');
        continue;
      }
      const partner = candidates[0];
      if (partner) {
        const previousLink = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(partner.id);
        if (previousLink && !ownerIds.has(previousLink.parent_id)) {
          issues.push('Conferir o vínculo de ' + group.partner + ' antes de alterar outro grupo.');
          continue;
        }
      }
      const remove = [...owners.slice(1), ...rows.filter((row) => group.placeholder(row.name) && !ownerIds.has(row.id))];
      const ids = [...ownerIds, ...remove.map((row) => row.id), ...(partner ? [partner.id] : [])];
      const snapshot = ids.map((id) => ({
        response: db.prepare('SELECT * FROM responses WHERE id = ?').get(id),
        override: db.prepare('SELECT * FROM companion_overrides WHERE response_id = ?').get(id),
        links: db.prepare('SELECT * FROM organizer_companion_links WHERE parent_id = ? OR child_id = ?').all(id, id),
        details: db.prepare('SELECT * FROM souvenir_details WHERE person_key = ? OR substr(person_key, 1, length(?)) = ?')
          .all(id, 'companion:' + id + ':', 'companion:' + id + ':'),
      }));
      for (const row of remove) {
        db.prepare('DELETE FROM companion_overrides WHERE response_id = ?').run(row.id);
        db.prepare('DELETE FROM organizer_companion_links WHERE parent_id = ? OR child_id = ?').run(row.id, row.id);
        db.prepare('DELETE FROM organizer_attendance_pending WHERE response_id = ?').run(row.id);
        const prefix = 'companion:' + row.id + ':';
        db.prepare('DELETE FROM souvenir_details WHERE person_key = ? OR substr(person_key, 1, length(?)) = ?').run(row.id, prefix, prefix);
        db.prepare('DELETE FROM responses WHERE id = ?').run(row.id);
      }
      const note = group.name === 'Wellington' ? owner.note.replace(/\b(?:tias|thias)\b/giu, 'Thaís') : owner.note;
      db.prepare('UPDATE responses SET name = ?, note = ?, updated_at = ? WHERE id = ?').run(group.name, note, now, owner.id);
      db.prepare('DELETE FROM organizer_companion_links WHERE parent_id = ? OR child_id = ?').run(owner.id, owner.id);
      if (partner) {
        db.prepare('UPDATE responses SET name = ?, updated_at = ? WHERE id = ?').run(group.partner, now, partner.id);
        db.prepare('INSERT INTO organizer_companion_links VALUES (?, ?, ?) ON CONFLICT(child_id) DO UPDATE SET parent_id = excluded.parent_id, kind = excluded.kind')
          .run(owner.id, partner.id, 'partner');
      }
      db.prepare('INSERT INTO companion_overrides VALUES (?, ?, ?) ON CONFLICT(response_id) DO UPDATE SET companions = excluded.companions, note_snapshot = excluded.note_snapshot')
        .run(owner.id, JSON.stringify(partner ? [] : [group.partner]), note);
      for (const [key, gender] of [[owner.id, group.name === 'Wellington' ? 'male' : 'female'],
        [partner?.id || 'companion:' + owner.id + ':' + norm(group.partner), group.name === 'Wellington' ? 'female' : 'male']]) {
        db.prepare("INSERT INTO souvenir_details VALUES (?, ?, 'unknown', 0, '') ON CONFLICT(person_key) DO UPDATE SET gender = excluded.gender").run(key, gender);
      }
      outcomes.push({ parent_id: owner.id, name: group.name, partner: group.partner, removed: remove.map((row) => row.id), snapshot });
    }
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)').run(coupleCorrectionId, JSON.stringify({ outcomes, issues }), now);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function orderCorrectedCouples(people) {
  const ownerIds = new Set(people.filter((row) => groups.some((group) => group.name === row.name)).map((row) => row.id));
  const result = [];
  for (const row of people) {
    if (ownerIds.has(row.parent_id)) continue;
    result.push(row);
    if (ownerIds.has(row.id)) result.push(...people.filter((child) => child.parent_id === row.id));
  }
  return result;
}
