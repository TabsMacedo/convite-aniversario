const norm = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().trim().replace(/\s+/gu, ' ');
export const documentReconciliationId = 'document-roster-review-2026-12-01-v1';

// Fonte: DOCX exportado em 01/12/2026 e esclarecimentos da organizadora nesta conversa.
export function reconcileDocumentRoster(db) {
  if (db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(documentReconciliationId)) return;
  const rows = db.prepare('SELECT * FROM responses').all();
  const one = (names) => {
    const matches = rows.filter((row) => names.some((name) => norm(row.name) === name || norm(row.name).startsWith(name + ' ')));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const issues = [], snapshots = [];
  const detail = (key, gender, age, child) => {
    snapshots.push({ detail: db.prepare('SELECT * FROM souvenir_details WHERE person_key = ?').get(key) });
    db.prepare("INSERT INTO souvenir_details VALUES (?, ?, ?, ?, '') ON CONFLICT(person_key) DO UPDATE SET gender = excluded.gender, age_band = excluded.age_band, is_child = excluded.is_child")
      .run(key, gender, age, child ? 1 : 0);
  };
  const childKey = (owner, name) => {
    const real = rows.filter((row) => norm(row.name) === norm(name) && db.prepare('SELECT child_id FROM organizer_companion_links WHERE parent_id = ? AND child_id = ?').get(owner.id, row.id));
    return real.length === 1 ? real[0].id : 'companion:' + owner.id + ':' + norm(name);
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    const angelita = one(['angelita']);
    if (angelita) {
      const previous = db.prepare('SELECT * FROM companion_overrides WHERE response_id = ?').get(angelita.id);
      snapshots.push({ parent_id: angelita.id, override: previous });
      const extra = [];
      for (const name of ['Matheus dos Anjos', 'Malu', 'Maitê']) {
        const existing = rows.filter((row) => row.id !== angelita.id && norm(row.name) === norm(name));
        if (existing.length > 1) throw new Error('Correspondência ambígua no grupo da Angelita.');
        if (existing.length) {
          const link = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(existing[0].id);
          if (link && link.parent_id !== angelita.id) throw new Error('Acompanhante da Angelita já vinculado a outro grupo.');
          db.prepare('INSERT INTO organizer_companion_links VALUES (?, ?, ?) ON CONFLICT(child_id) DO NOTHING')
            .run(angelita.id, existing[0].id, name === 'Matheus dos Anjos' ? 'partner' : 'child');
        } else extra.push(name);
      }
      db.prepare('INSERT INTO companion_overrides VALUES (?, ?, ?) ON CONFLICT(response_id) DO UPDATE SET companions = excluded.companions, note_snapshot = excluded.note_snapshot')
        .run(angelita.id, JSON.stringify(extra), angelita.note);
      detail(childKey(angelita, 'Malu'), 'female', 'unknown', true);
      detail(childKey(angelita, 'Maitê'), 'female', 'under_12', true);
    } else issues.push('Conferir o cadastro da Angelita antes de completar o grupo de quatro pessoas.');

    const jaqueline = one(['jaqueline']);
    if (jaqueline) {
      detail(childKey(jaqueline, 'Gabriel'), 'male', 'under_12', true);
      detail(childKey(jaqueline, 'Guilherme'), 'male', 'from_12', false);
    }
    const pamela = one(['pamela']);
    if (pamela) {
      detail(childKey(pamela, 'Henry Paes'), 'male', 'under_12', true);
      detail(childKey(pamela, 'Guilherme'), 'male', 'from_12', false);
    }
    const pietra = one(['pietra']);
    if (pietra) detail(pietra.id, 'female', 'from_12', false);

    const stefany = one(['stefany', 'stephanie']);
    if (stefany) {
      detail(childKey(stefany, 'Laís'), 'female', 'unknown', true);
      for (const name of ['Enteado 1 da Stefany', 'Enteado 2 da Stefany']) detail(childKey(stefany, name), 'male', 'unknown', true);
      const original = db.prepare('SELECT data FROM organizer_party_plan WHERE id = ?').get('party-guests-2026-11-18-v1');
      if (original) {
        snapshots.push({ previous_plan: original.data });
        const plan = JSON.parse(original.data);
        const family = plan.outcomes.find((row) => row.key === 'stephanie');
        if (family) family.parent_id = stefany.id;
        db.prepare('UPDATE organizer_party_plan SET data = ? WHERE id = ?').run(JSON.stringify(plan), 'party-guests-2026-11-18-v1');
      }
    }
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)').run(documentReconciliationId, JSON.stringify({ issues, snapshots }), new Date().toISOString());
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
