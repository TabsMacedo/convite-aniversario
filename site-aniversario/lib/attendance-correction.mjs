const norm = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().trim().replace(/\s+/gu, ' ');
export const attendanceCorrectionId = 'jaqueline-four-remove-henrique-2026-11-30-v1';

export function registerAttendanceCorrection(db) {
  if (db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(attendanceCorrectionId)) return;
  const issues = [], snapshots = [];
  const now = new Date().toISOString();
  const rows = db.prepare('SELECT * FROM responses').all();
  const owners = (prefix) => rows.filter((row) => norm(row.name).split(' ')[0] === prefix);
  const saveOverride = (owner, names) => db.prepare('INSERT INTO companion_overrides VALUES (?, ?, ?) ON CONFLICT(response_id) DO UPDATE SET companions = excluded.companions, note_snapshot = excluded.note_snapshot').run(owner.id, JSON.stringify(names), owner.note);
  const snapshot = (owner) => snapshots.push({ response: owner,
    override: db.prepare('SELECT * FROM companion_overrides WHERE response_id = ?').get(owner.id),
    links: db.prepare('SELECT * FROM organizer_companion_links WHERE parent_id = ? OR child_id = ?').all(owner.id, owner.id) });
  db.exec('BEGIN IMMEDIATE');
  try {
    const jaques = owners('jaqueline');
    if (jaques.length === 1) {
      const owner = jaques[0];
      snapshot(owner);
      const additional = [], retained = [];
      for (const name of ['Alexandre', 'Gabriel', 'Guilherme']) {
        const candidates = rows.filter((row) => row.id !== 'family-gabriel' && row.id !== owner.id && (norm(row.name) === norm(name) || norm(row.name).startsWith(norm(name) + ' ')));
        const linked = candidates.filter((row) => db.prepare('SELECT child_id FROM organizer_companion_links WHERE parent_id = ? AND child_id = ?').get(owner.id, row.id));
        const possible = linked.length ? linked : candidates;
        if (possible.length > 1) { issues.push('Conferir qual ' + name + ' acompanha Jaqueline; homônimos preservados.'); continue; }
        const person = possible[0];
        const key = person?.id || 'companion:' + owner.id + ':' + norm(name);
        if (person) {
          const link = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(person.id);
          if (link && link.parent_id !== owner.id) { issues.push(name + ' já pertence a outro grupo; conferir antes de transferir.'); continue; }
          db.prepare('INSERT INTO organizer_companion_links VALUES (?, ?, ?) ON CONFLICT(child_id) DO NOTHING').run(owner.id, person.id, name === 'Alexandre' ? 'relative' : 'child');
          retained.push(person.id);
        } else additional.push(name);
        db.prepare("INSERT INTO souvenir_details VALUES (?, 'male', 'unknown', ?, '') ON CONFLICT(person_key) DO NOTHING").run(key, name === 'Alexandre' ? 0 : 1);
      }
      if (!issues.length) {
        for (const link of db.prepare('SELECT child_id FROM organizer_companion_links WHERE parent_id = ?').all(owner.id)) {
          if (!retained.includes(link.child_id)) db.prepare('DELETE FROM organizer_companion_links WHERE child_id = ?').run(link.child_id);
        }
        saveOverride(owner, additional);
      }
    } else issues.push('Localizar o cadastro único da Jaqueline para registrar ela e três acompanhantes.');

    const pamelas = owners('pamela');
    if (pamelas.length === 1) {
      const owner = pamelas[0];
      snapshot(owner);
      const override = db.prepare('SELECT * FROM companion_overrides WHERE response_id = ?').get(owner.id);
      if (override) saveOverride(owner, JSON.parse(override.companions).filter((name) => !/^henrique(?:\s|$)/u.test(norm(name))));
      for (const row of rows.filter((row) => /^henrique(?:\s|$)/u.test(norm(row.name)))) {
        const link = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(row.id);
        if (link?.parent_id !== owner.id) continue;
        snapshot(row);
        db.prepare('DELETE FROM companion_overrides WHERE response_id = ?').run(row.id);
        db.prepare('DELETE FROM organizer_companion_links WHERE child_id = ? OR parent_id = ?').run(row.id, row.id);
        db.prepare('DELETE FROM organizer_attendance_pending WHERE response_id = ?').run(row.id);
        db.prepare('DELETE FROM souvenir_details WHERE person_key = ?').run(row.id);
        db.prepare('DELETE FROM responses WHERE id = ?').run(row.id);
      }
      const prefix = 'companion:' + owner.id + ':henrique';
      db.prepare('DELETE FROM souvenir_details WHERE person_key = ?').run(prefix);
    } else issues.push('Localizar o cadastro único da Pâmela para retirar Henrique.');
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)').run(attendanceCorrectionId, JSON.stringify({ issues, snapshots }), now);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
