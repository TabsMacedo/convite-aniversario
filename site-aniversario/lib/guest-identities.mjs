const normalize = (name) => name.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLocaleLowerCase('pt-BR').trim().replace(/\s+/gu, ' ');
const sourceRank = (row) => row.id.startsWith('companion:') ? 2 : row.id.startsWith('family-organizer-') ? 1 : 0;
const isMariaRoberta = (name) => normalize(name) === 'maria roberta' || normalize(name).startsWith('maria roberta ');

// Identidade confirmada pela Tábata. Mantém os registros originais e seus cookies no banco.
export function uniqueMariaRoberta(people) {
  const matches = people.filter((row) => isMariaRoberta(row.name));
  if (matches.length < 2) return people;
  const ordered = [...matches].sort((a, b) => sourceRank(a) - sourceRank(b) ||
    String(b.updated_at).localeCompare(String(a.updated_at)) || a.id.localeCompare(b.id));
  const primary = ordered[0];
  const removed = new Set(ordered.slice(1).map((row) => row.id));
  const ids = new Set(matches.map((row) => row.id));
  const affected = new Set([primary.id, ...matches.map((row) => row.parent_id).filter(Boolean)]);
  const classified = ordered.find((row) => row.souvenir && (row.souvenir.gender !== 'unknown' || row.souvenir.age_band !== 'unknown')) || primary;
  const merged = {
    ...primary,
    name: normalize(primary.name) === 'maria roberta' ? 'Maria Roberta' : primary.name,
    note: [...new Set(ordered.map((row) => row.note).filter(Boolean))].join('\n\n'),
    souvenir: primary.souvenir && { ...classified.souvenir, person_key: primary.souvenir.person_key },
    merged_records: ordered.map((row) => ({ id: row.id, name: row.name, status: row.status, note: row.note, parent_id: row.parent_id })),
  };
  const result = people.filter((row) => !removed.has(row.id)).map((row) => {
    if (row.id === primary.id) return merged;
    return removed.has(row.parent_id) ? { ...row, parent_id: primary.id } : row;
  });
  return result.map((row) => {
    if (!affected.has(row.id)) return row;
    const children = result.filter((child) => child.parent_id === row.id && child.id !== row.id);
    const original = people.find((person) => person.id === row.id);
    const originalChildren = people.filter((child) => child.parent_id === row.id).length;
    const references = Math.max(0, (original.group_size || 1) - 1 - originalChildren);
    if (!row.group_size && !children.length) return row;
    const registered = [...(row.registered_companions || [])].filter((name) =>
      !isMariaRoberta(name) || children.some((child) => ids.has(child.id)) || references > 0);
    return { ...row, group_size: 1 + children.length + references,
      additional_companions: children.filter((child) => child.id.startsWith('companion:')).map((child) => child.name),
      registered_companions: [...new Set([...registered, ...children.filter((child) => !child.id.startsWith('companion:')).map((child) => child.name)])],
    };
  });
}
