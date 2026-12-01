import { randomBytes, createHash } from 'node:crypto';
import { expandCompanions, parseCompanions } from './companions.mjs';
import { guestChangesId, aolibamaGroupId, registerJaquelineChildren } from './guest-changes.mjs';
import { uniqueMariaRoberta } from './guest-identities.mjs';
import { coupleCorrectionId, orderCorrectedCouples } from './couple-corrections.mjs';
import { attendanceCorrectionId } from './attendance-correction.mjs';
import { documentReconciliationId } from './document-reconciliation.mjs';

const originalUpdate = 'party-guests-2026-11-18-v1';
export const release = 'party-guests-2026-12-01-v6';
export const souvenirRule = 'Criança é quem tem menos de 12 anos: a partir de 12 anos não entra na contagem de crianças. Mulheres e meninas de qualquer idade e meninos menores de 12 anos recebem lembrancinha. Homens e meninos a partir de 12 anos não recebem. Idades consideradas em 30/01/2027.';
const norm = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLocaleLowerCase('pt-BR').trim().replace(/\s+/gu, ' ');
const person = (name, gender, kind = 'adult', extra = {}) => ({ name, gender, kind, ...extra });
const groups = [
  { key: 'william', name: 'William', confirmed: true, people: [person('Ju', 'female', 'partner'), person('Heitor', 'male', 'child')] },
  { key: 'jefferson', name: 'Jefferson', confirmed: true, people: [person('Natália', 'female', 'partner')] },
  { key: 'vitoria', name: 'Vitória', gender: 'female', confirmed: true, people: [person('Marido da Vitória (nome a confirmar)', 'male', 'partner', { unnamed: true }), person('Filha 1 da Vitória (nome a confirmar)', 'female', 'child', { unnamed: true }), person('Filha 2 da Vitória (nome a confirmar)', 'female', 'child', { unnamed: true })] },
  { key: 'wellington', name: 'Wellington', confirmed: true, people: [person('Namorada do Wellington (nome a confirmar)', 'female', 'partner', { unnamed: true })] },
  { key: 'maria-roberta', name: 'Maria Roberta', gender: 'female', confirmed: true, people: [] },
  { key: 'daiane', name: 'Daiane', gender: 'female', confirmed: true, people: [person('Filha da Daiane (possivelmente Eloá)', 'female', 'child', { unnamed: true, aliases: ['Eloá'], note: 'Confirmar com Daiane se o nome é Eloá.' })] },
  { key: 'leticia', name: 'Letícia', gender: 'female', confirmed: true, people: [person('Renan', 'male', 'partner')] },
  { key: 'maicon', name: 'Maicon', confirmed: true, people: [person('Ana', 'female', 'partner')] },
  { key: 'angelita', name: 'Angelita', gender: 'female', people: [person('Filha da Angelita (nome a confirmar)', 'female', 'child', { unnamed: true }), person('Bebê da Angelita (nome a confirmar)', 'unknown', 'child', { unnamed: true, age_band: 'under_12' })] },
  { key: 'stephanie', name: 'Stephanie', gender: 'female', people: [person('Laís', 'female', 'child'), person('Manoel', 'male', 'child', { aliases: ['Enteado 1 da Stefany'] }), person('Enzo', 'male', 'child', { aliases: ['Enteado 2 da Stefany'] })] },
  { key: 'jaqueline', name: 'Jaqueline', gender: 'female', people: [person('Guilherme', 'male', 'child'), person('Gabriel', 'male', 'child')] },
  { key: 'pamela', name: 'Pâmela', gender: 'female', people: [] },
];
const rowKey = (row) => row.is_companion && row.parent_id && row.id.startsWith('companion:')
  ? 'companion:' + row.parent_id + ':' + norm(row.name) : row.id;
const matchesName = (actual, expected) => norm(actual) === norm(expected) || norm(actual).startsWith(norm(expected) + ' ');
const isGeneric = (name) => /^(?:conjuge ou companheiro|filho\(a\)|enteado\(a\)|acompanhante|esposo$|esposa$|marido$|namorada$|namorado$|entead[oa]\s*\d|filh[oa]\s*\d)/u.test(norm(name));
function resolveName(rows, name) {
  const exact = rows.filter((row) => norm(row.name) === norm(name));
  return exact.length ? exact : rows.filter((row) => matchesName(row.name, name));
}
function links(db) { return db.prepare('SELECT * FROM organizer_companion_links').all(); }
function roster(db) {
  return expandCompanions(db.prepare('SELECT id, name, status, note, created_at, updated_at FROM responses').all(),
    db.prepare('SELECT * FROM companion_overrides').all(), links(db));
}
function saveDetail(db, row, fact, note = '') {
  const age = fact.age_band || (fact.kind === 'child' ? 'unknown' : 'from_12');
  db.prepare('INSERT INTO souvenir_details (person_key, gender, age_band, is_child, note) VALUES (?, ?, ?, ?, ?) ON CONFLICT(person_key) DO NOTHING')
    .run(rowKey(row), fact.gender || 'unknown', age, fact.kind === 'child' ? 1 : 0, note || fact.note || '');
}
export function registerPartyUpdate(db, apply = true) {
  db.exec("CREATE TABLE IF NOT EXISTS organizer_companion_links (parent_id TEXT NOT NULL, child_id TEXT PRIMARY KEY, kind TEXT NOT NULL) STRICT;");
  db.exec("CREATE TABLE IF NOT EXISTS souvenir_details (person_key TEXT PRIMARY KEY, gender TEXT NOT NULL, age_band TEXT NOT NULL, is_child INTEGER NOT NULL, note TEXT NOT NULL) STRICT;");
  db.exec("CREATE TABLE IF NOT EXISTS organizer_attendance_pending (response_id TEXT PRIMARY KEY) STRICT;");
  db.exec("CREATE TABLE IF NOT EXISTS organizer_party_plan (id TEXT PRIMARY KEY, data TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT;");
  if (!apply) return;
  if (db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(originalUpdate)) {
    registerGuestReview(db);
    return;
  }
  const now = new Date().toISOString();
  const outcomes = [], issues = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const group of groups) {
      let rows = db.prepare('SELECT id, name, status, note, created_at, updated_at FROM responses').all();
      let candidates = resolveName(rows, group.name);
      if (candidates.length > 1) {
        issues.push('Há mais de um registro para ' + group.name + '; conferir o grupo antes de alterar.');
        outcomes.push({ key: group.key, parent_id: null });
        continue;
      }
      let owner = candidates[0];
      if (!owner) {
        const mentioned = resolveName(roster(db), group.name);
        if (mentioned.length) {
          issues.push(group.name + ' já aparece como acompanhante; conferir o grupo antes de criar outra resposta.');
          outcomes.push({ key: group.key, parent_id: null });
          continue;
        }
        if (!group.confirmed) {
          issues.push('Localizar o registro de ' + group.name + ' e conferir a presença da família.');
          outcomes.push({ key: group.key, parent_id: null });
          continue;
        }
        owner = { id: 'family-organizer-' + group.key, name: group.name, status: 'yes', note: 'Presença confirmada pela Tábata em 18/11/2026.', created_at: now, updated_at: now };
        const editHash = createHash('sha256').update(randomBytes(32)).digest('hex');
        db.prepare('INSERT INTO responses (id, edit_hash, name, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(owner.id, editHash, owner.name, owner.status, owner.note, now, now);
        rows.push(owner);
      }
      if (group.confirmed) db.prepare("UPDATE responses SET status = 'yes', updated_at = ? WHERE id = ?").run(now, owner.id);
      saveDetail(db, owner, { gender: group.gender || 'male', kind: 'adult' });
      const expanded = roster(db);
      const ownerView = expanded.find((row) => row.id === owner.id);
      const current = expanded.filter((row) => row.parent_id === owner.id);
      const roleHints = parseCompanions(owner.note).people;
      let additional = [...(ownerView.additional_companions || [])];
      const consumed = new Set();
      const facts = [];
      for (const desired of group.people) {
        let inGroup = current.filter((row) => !consumed.has(row.id) && [desired.name, ...(desired.aliases || [])].some((name) => matchesName(row.name, name)));
        if (inGroup.length > 1) {
          issues.push('Conferir ' + desired.name + ' no grupo de ' + owner.name + ': nome repetido.');
          continue;
        }
        let actual = inGroup[0];
        if (!actual && (desired.unnamed || desired.kind === 'partner')) {
          const byRole = current.filter((row) => !consumed.has(row.id) && roleHints.some((hint) => hint.named && matchesName(row.name, hint.name) && (hint.kind === desired.kind || desired.kind === 'child' && hint.kind === 'stepchild')));
          if (byRole.length === 1) {
            actual = byRole[0];
            if (!desired.unnamed && !matchesName(actual.name, desired.name)) issues.push('Conferir se ' + actual.name + ', acompanhante de ' + owner.name + ', corresponde ao nome informado ' + desired.name + '. Registro existente preservado.');
          }
        }
        if (!actual && desired.unnamed) {
          const generic = current.filter((row) => !consumed.has(row.id) && (
            desired.kind === 'partner' ? /conjuge|companheir|espos|marido|namorad/u.test(norm(row.name))
              : /filh|entead|crianca|bebe/u.test(norm(row.name))));
          actual = generic[0];
        }
        if (actual) {
          consumed.add(actual.id);
          // Nomes já existentes são mantidos. Só troca rótulos genéricos pelos nomes informados.
          if (isGeneric(actual.name) && !desired.unnamed) {
            additional = additional.map((name) => name === actual.name ? desired.name : name);
            actual = { ...actual, name: desired.name };
          }
          facts.push({ actual, desired });
          continue;
        }
        const existing = desired.unnamed && !desired.aliases ? [] : rows.filter((row) => row.id !== owner.id && row.id !== 'family-gabriel' &&
          [desired.name, ...(desired.aliases || [])].some((name) => matchesName(row.name, name)));
        if (existing.length > 1) {
          issues.push('Conferir ' + desired.name + ': há mais de um registro possível; acompanhante não duplicado.');
          continue;
        }
        if (existing.length === 1) {
          const child = existing[0];
          const alreadyLinked = db.prepare('SELECT parent_id FROM organizer_companion_links WHERE child_id = ?').get(child.id);
          if (alreadyLinked && alreadyLinked.parent_id !== owner.id) {
            issues.push(child.name + ' já pertence a outro grupo; conferir parentesco.');
            continue;
          }
          db.prepare('INSERT INTO organizer_companion_links VALUES (?, ?, ?) ON CONFLICT(child_id) DO NOTHING').run(owner.id, child.id, desired.kind);
          if (group.confirmed) db.prepare("UPDATE responses SET status = 'yes', updated_at = ? WHERE id = ?").run(now, child.id);
          facts.push({ actual: child, desired });
          continue;
        }
        const otherMention = expanded.filter((row) => row.parent_id !== owner.id && !(desired.kind === 'child' && row.id === 'family-gabriel') && [desired.name, ...(desired.aliases || [])].some((name) => matchesName(row.name, name)));
        if (otherMention.length) {
          issues.push(desired.name + ' já aparece em outro grupo; conferir antes de incluir novamente.');
          continue;
        }
        const genericIndex = additional.findIndex((name) => {
          if (!isGeneric(name) || !current.some((row) => row.name === name && !consumed.has(row.id))) return false;
          if (desired.kind === 'partner') return /conjuge|companheir|espos|marido|namorad/u.test(norm(name));
          return /filh|entead|crianca/u.test(norm(name));
        });
        if (genericIndex >= 0) {
          const oldName = additional[genericIndex];
          const replaced = current.find((row) => row.name === oldName);
          if (replaced) consumed.add(replaced.id);
          additional[genericIndex] = desired.name;
        }
        else if (desired.unnamed && current.some((row) => !consumed.has(row.id) && !isGeneric(row.name))) {
          issues.push('Identificar ' + desired.name + ' entre os acompanhantes existentes; não somar outra pessoa ainda.');
          continue;
        } else additional.push(desired.name);
        const next = { id: 'companion:new', parent_id: owner.id, is_companion: true, name: desired.name };
        facts.push({ actual: next, desired });
      }
      const names = [...new Map(additional.map((name) => [norm(name), name])).values()];
      db.prepare('INSERT INTO companion_overrides VALUES (?, ?, ?) ON CONFLICT(response_id) DO UPDATE SET companions = excluded.companions, note_snapshot = excluded.note_snapshot')
        .run(owner.id, JSON.stringify(names), owner.note);
      for (const { actual, desired } of facts) saveDetail(db, actual, desired);
      outcomes.push({ key: group.key, parent_id: owner.id });
    }
    for (const name of ['Manoela Gianini', 'Vinícius']) {
      const rows = db.prepare('SELECT id, name FROM responses').all();
      const aliases = name === 'Manoela Gianini' ? ['Manoela Gianini', 'Manuela Gianini', 'Banu', 'Manu'] : [name];
      const matches = rows.filter((row) => aliases.some((alias) => matchesName(row.name, alias)));
      if (matches.length > 1) { issues.push('Conferir os registros de ' + name + ': homônimos.'); continue; }
      let row = matches[0];
      if (!row) {
        const mentions = roster(db).filter((row) => aliases.some((alias) => matchesName(row.name, alias)));
        if (mentions.length) { issues.push(name + ' aparece como acompanhante; conferir a falta de confirmação no grupo.'); continue; }
        row = { id: 'family-organizer-pending-' + (name === 'Manoela Gianini' ? 'banu' : norm(name)), name };
        const editHash = createHash('sha256').update(randomBytes(32)).digest('hex');
        db.prepare("INSERT INTO responses (id, edit_hash, name, status, note, created_at, updated_at) VALUES (?, ?, ?, 'maybe', ?, ?, ?)")
          .run(row.id, editHash, row.name, 'Ainda não confirmou, conforme informado pela Tábata em 18/11/2026. Não respondeu Talvez.', now, now);
      }
      db.prepare('INSERT INTO organizer_attendance_pending VALUES (?) ON CONFLICT DO NOTHING').run(row.id);
    }
    // Classificações explicitadas pelo parentesco no projeto anterior; sem estimar idades de crianças.
    for (const [id, gender] of [['family-tabata','female'],['family-gabriel','male'],['family-marcelo','male'],['family-patricia','female'],['family-carlos-de-macedo-pai','male'],['family-kalel','male'],['family-elza','female'],['family-nenem','male']]) {
      const row = db.prepare('SELECT id, name FROM responses WHERE id = ?').get(id);
      if (row) saveDetail(db, row, { gender, kind: 'adult' });
    }
    db.prepare('INSERT INTO organizer_party_plan VALUES (?, ?, ?)').run(originalUpdate, JSON.stringify({ outcomes, issues }), now);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  registerGuestReview(db);
}

// A faixa antiga "até 12" não distingue 11 de 12 anos. Precisa de nova conferência.
function registerGuestReview(db) {
  db.exec('CREATE TABLE IF NOT EXISTS organizer_updates (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('SELECT id FROM organizer_updates WHERE id = ?').get(release)) {
      db.prepare("UPDATE souvenir_details SET age_band = 'unknown', note = CASE WHEN note = '' THEN ? ELSE note || char(10) || ? END WHERE age_band = 'up_to_12'")
        .run('Conferir idade: a faixa anterior incluía 12 anos.', 'Conferir idade: a faixa anterior incluía 12 anos.');
      db.prepare("UPDATE souvenir_details SET age_band = 'from_12' WHERE age_band = 'over_12'").run();
      db.prepare('INSERT INTO organizer_updates VALUES (?, ?)').run(release, new Date().toISOString());
    }
    const correction = 'manoela-gianini-2026-11-30-v1';
    if (!db.prepare('SELECT id FROM organizer_updates WHERE id = ?').get(correction)) {
      const rows = db.prepare('SELECT id, name FROM responses').all();
      const fixed = rows.find((row) => row.id === 'family-organizer-pending-banu');
      const candidates = rows.filter((row) => ['banu', 'manu', 'manuela gianini', 'manoela gianini'].includes(norm(row.name)));
      const target = fixed || (candidates.length === 1 ? candidates[0] : undefined);
      if (target) {
        db.prepare('UPDATE responses SET name = ?, updated_at = ? WHERE id = ?').run('Manoela Gianini', new Date().toISOString(), target.id);
        db.prepare('INSERT INTO organizer_updates VALUES (?, ?)').run(correction, new Date().toISOString());
      }
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  registerJaquelineChildren(db);
}

export function duplicateNames(people) {
  const names = new Map();
  for (const row of people) {
    if (isGeneric(row.name) || /nome a confirmar|possivelmente/u.test(norm(row.name))) continue;
    const normalized = norm(row.name);
    const key = ['banu', 'manu', 'manuela gianini'].includes(normalized) ? 'manoela gianini' : normalized;
    names.set(key, [...(names.get(key) || []), row]);
  }
  return [...names.values()].filter((rows) => rows.length > 1 && !(rows.length === 2 && rows[0].confirmed_homonym &&
    rows.every((row) => row.confirmed_homonym === rows[0].confirmed_homonym))).map((rows) => ({
    name: rows[0].name,
    people: rows.map((row) => ({ id: row.id, name: row.name, status: row.status,
      family: people.find((parent) => parent.id === row.parent_id)?.name || 'Registro individual' })),
  }));
}
export function partyLinks(db) { return links(db); }
export function attendanceRows(db, rows) {
  const pending = new Set(db.prepare('SELECT response_id FROM organizer_attendance_pending').all().map((row) => row.response_id));
  return rows.map((row) => pending.has(row.id) ? { ...row, status: 'pending' } : row);
}
export function classifyPeople(db, people) {
  const details = new Map(db.prepare('SELECT * FROM souvenir_details').all().map((row) => [row.person_key, row]));
  const saved = db.prepare('SELECT data FROM organizer_party_plan WHERE id = ?').get(originalUpdate);
  const jaquelineId = saved && JSON.parse(saved.data).outcomes.find((row) => row.key === 'jaqueline')?.parent_id;
  const cousins = jaquelineId ? people.filter((row) => row.parent_id === jaquelineId && norm(row.name) === 'gabriel' && row.id !== 'family-gabriel') : [];
  const cousinId = cousins.length === 1 ? cousins[0].id : undefined;
  const pamelaId = saved && JSON.parse(saved.data).outcomes.find((row) => row.key === 'pamela')?.parent_id;
  const guilhermes = people.filter((row) => norm(row.name) === 'guilherme' && row.parent_id && [jaquelineId, pamelaId].includes(row.parent_id));
  const distinctGuilhermes = guilhermes.length === 2 && new Set(guilhermes.map((row) => row.parent_id)).size === 2 &&
    db.prepare('SELECT id FROM organizer_party_plan WHERE id = ?').get(documentReconciliationId);
  return orderCorrectedCouples(uniqueMariaRoberta(people.map((row) => {
    const detail = details.get(rowKey(row));
    const identity = row.id === 'family-gabriel' ? 'Marido da Tábata; pessoa diferente do Gabriel, priminho pequeno.'
      : row.id === cousinId ? 'Priminho pequeno da Tábata; pessoa diferente do Gabriel, marido da Tábata.' : '';
    const confirmedHomonym = cousinId && people.some((person) => person.id === 'family-gabriel') &&
      (row.id === 'family-gabriel' || row.id === cousinId) ? 'gabriel-husband-and-cousin' :
      distinctGuilhermes && guilhermes.some((person) => person.id === row.id) ? 'guilherme-jaqueline-and-pamela' : undefined;
    let eligibility = 'unknown';
    if (detail?.gender === 'female' || detail?.age_band === 'under_12') eligibility = 'yes';
    else if (detail?.gender === 'male' && detail?.age_band === 'from_12') eligibility = 'no';
    return { ...row, confirmed_homonym: confirmedHomonym, souvenir: { person_key: rowKey(row), gender: detail?.gender || 'unknown', age_band: detail?.age_band || 'unknown', is_child: detail?.age_band === 'under_12', child_mentioned: Boolean(detail?.is_child), note: [detail?.note, identity].filter(Boolean).join(' '), eligibility } };
  })));
}
export function partyPlan(db, people) {
  const saved = db.prepare('SELECT data FROM organizer_party_plan WHERE id = ?').get(originalUpdate);
  const state = saved ? JSON.parse(saved.data) : { outcomes: [], issues: [] };
  const children = [];
  const represented = new Set();
  for (const group of groups) {
    const parentId = state.outcomes.find((row) => row.key === group.key)?.parent_id;
    const family = people.filter((row) => row.parent_id === parentId && parentId);
    const used = new Set();
    for (const expected of group.people.filter((row) => row.kind === 'child')) {
      let actual = family.find((row) => !used.has(row.id) && [expected.name, ...(expected.aliases || [])].some((name) => matchesName(row.name, name)));
      if (!actual && expected.unnamed) actual = family.find((row) => !used.has(row.id) && (row.souvenir.child_mentioned || row.souvenir.is_child) &&
        (expected.gender === 'unknown' || row.souvenir.gender === expected.gender));
      if (actual) { used.add(actual.id); represented.add(actual.id); }
      children.push({ id: actual?.id, family: group.name, name: actual?.name || expected.name, status: actual?.status || 'unverified', gender: actual?.souvenir.gender || expected.gender,
        age_band: actual?.souvenir.age_band || expected.age_band || 'unknown', eligibility: actual?.souvenir.eligibility || (expected.gender === 'female' || expected.age_band === 'under_12' ? 'yes' : 'unknown'),
        note: [actual?.souvenir.note, expected.note || (expected.unnamed ? 'Conferir nome.' : '')].filter(Boolean).join(' ') });
    }
  }
  // Deduplica por pessoa; permite outras crianças da mesma família.
  for (const row of people.filter((row) => (row.souvenir.is_child || row.souvenir.child_mentioned) && !represented.has(row.id))) {
    represented.add(row.id);
    children.push({ id: row.id, family: people.find((parent) => parent.id === row.parent_id)?.name || 'Conferir responsável', name: row.name, status: row.status, ...row.souvenir });
  }
  const confirmed = people.filter((row) => row.status === 'yes');
  const duplicates = duplicateNames(people);
  const guestIssues = [guestChangesId, aolibamaGroupId, coupleCorrectionId, attendanceCorrectionId, documentReconciliationId].flatMap((id) => {
    const saved = db.prepare('SELECT data FROM organizer_party_plan WHERE id = ?').get(id);
    return saved ? JSON.parse(saved.data).issues : [];
  });
  const review = db.prepare('SELECT data FROM organizer_party_plan WHERE id = ?').get(documentReconciliationId);
  const reconciled = review && JSON.parse(review.data).issues.length === 0;
  const previousIssues = state.issues.filter((issue) => issue !== 'Há mais de um registro para Maria Roberta; conferir o grupo antes de alterar.' &&
    !(reconciled && /Identificar (?:Filha da Angelita|Bebê da Angelita|Terceira criança da Jaqueline)|Localizar o registro de Stephanie|Guilherme já aparece em outro grupo/u.test(issue)));
  const issues = [...previousIssues, ...guestIssues, ...duplicates.map((group) => 'Nome repetido para conferir: ' + group.name + ' (' + group.people.map((row) => row.family).join('; ') + '). Confirmar se é a mesma pessoa antes de unir registros.')];
  return { rule: souvenirRule, children, duplicates, issues, totals: {
    mentioned_children: children.filter((row) => row.age_band !== 'from_12').length,
    confirmed_children: confirmed.filter((row) => row.souvenir.age_band === 'under_12').length,
    children_pending_age: children.filter((row) => row.age_band === 'unknown').length,
    mentioned_from_12: children.filter((row) => row.age_band === 'from_12').length,
    confirmed_eligible: confirmed.filter((row) => row.souvenir.eligibility === 'yes').length,
    confirmed_ineligible: confirmed.filter((row) => row.souvenir.eligibility === 'no').length,
    confirmed_pending_classification: confirmed.filter((row) => row.souvenir.eligibility === 'unknown').length,
  } };
}
export function updateSouvenir(db, people, body) {
  const row = people.find((person) => person.id === body.response_id);
  if (!row) return { status: 404, error: 'Convidado não encontrado. Atualize a lista.' };
  if (!['female','male','unknown'].includes(body.gender) || !['under_12','from_12','unknown'].includes(body.age_band) || typeof body.is_child !== 'boolean') return { status: 400, error: 'Confira a classificação e a faixa de idade. Crianças têm menos de 12 anos.' };
  db.prepare('INSERT INTO souvenir_details VALUES (?, ?, ?, ?, ?) ON CONFLICT(person_key) DO UPDATE SET gender = excluded.gender, age_band = excluded.age_band, is_child = excluded.is_child')
    .run(row.souvenir?.person_key || rowKey(row), body.gender, body.age_band, body.is_child ? 1 : 0, '');
  return { status: 200, message: 'Classificação da lembrancinha salva.' };
}
