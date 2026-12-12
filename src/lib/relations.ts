/**
 * Relation categorisation for graph colouring & legends.
 *
 * relationType is free text produced by the wiki parser, the LLM lore pass and
 * the admin UI ("Father / Son", "Sworn Brother", "Nemesis", …). The graph needs
 * a small stable set of buckets so a reader can tell family from foe at a
 * glance without reading every edge label.
 */

export type RelationCategory = "family" | "friend" | "enemy" | "unknown" | "other";

export const RELATION_CATEGORIES: {
  id: RelationCategory;
  label: string;
  color: string;
}[] = [
  { id: "family", label: "Family", color: "#f472b6" },  { id: "friend", label: "Friend / Ally", color: "#34d399" },
  { id: "enemy", label: "Enemy / Rival", color: "#f87171" },
  { id: "unknown", label: "Unknown", color: "#94a3b8" },
  { id: "other", label: "Other", color: "#818cf8" },
];

const FAMILY =
  /\b(father|mother|parent|son|daughter|child|brother|sister|sibling|husband|wife|spouse|family|cousin|uncle|aunt|nephew|niece|grandfather|grandmother|grandpa|grandma|adoptive|adopted|step-?(father|mother|brother|sister|son|daughter|child)|in-?law|twin|kin|relative|ancestor|descendant)\b/i;

const ENEMY =
  /\b(enemy|enemies|rival|rivalry|nemesis|foe|opponent|antagonist|villain|adversary|hostile|hatred|hate|killer|murderer|assassin|target|bully|tormentor|captor|kidnapper)\b/i;

const FRIEND =
  /\b(friend|friends|friendship|ally|allies|alliance|partner|partners|companion|comrade|teammate|team|colleague|guild|crew|subordinate|superior|master|disciple|mentor|student|pupil|teacher|apprentice|contractor|contract|sidekick|boss|employer|employee|servant|butler|maid|guard|protector|ward|benefactor|sponsor|sworn)\b/i;

export function isUnknownRelation(relationType: string | null | undefined): boolean {
  return /^(?:unknown|mysterious|unrevealed)$/i.test((relationType || "").trim());
}

/** Bucket a free-text relation type. Family wins over friend ("Sworn Brother"). */
export function relationCategory(relationType: string | null | undefined): RelationCategory {
  const t = (relationType || "").trim();
  if (!t) return "other";
  if (isUnknownRelation(t)) return "unknown";
  if (FAMILY.test(t)) return "family";
  if (ENEMY.test(t)) return "enemy";
  if (FRIEND.test(t)) return "friend";
  return "other";
}

export function relationCategoryColor(relationType: string | null | undefined): string {
  const id = relationCategory(relationType);
  return RELATION_CATEGORIES.find((c) => c.id === id)!.color;
}

// ---------------------------------------------------------------------------
// Directional labels: a stored row A→B describes B's role relative to A
// ("Wife" = B is A's wife). When B is the selected node the same pair must
// read from B's side ("Husband", arrow B→A) — ideally from B's own outgoing
// row when one exists (the extractor usually writes both directions), else
// from the reciprocal label below.
// ---------------------------------------------------------------------------

export interface DirectedRelationType {
  type: string;
  isSensitive: boolean;
  source?: string;
  target?: string;
}

export interface DirectionalEdge {
  source: string;
  target: string;
  relationType: string;
  relationTypes?: DirectedRelationType[];
  isSensitive: boolean;
}

const RECIPROCAL: Record<string, string> = {
  wife: "Husband",
  husband: "Wife",
  "ex-wife": "Ex-husband",
  "ex-husband": "Ex-wife",
  girlfriend: "Boyfriend",
  boyfriend: "Girlfriend",
  superior: "Subordinate",
  subordinate: "Superior",
  master: "Disciple",
  disciple: "Master",
  mentor: "Disciple",
  teacher: "Student",
  student: "Teacher",
  guardian: "Ward",
  ward: "Guardian",
  ancestor: "Descendant",
  descendant: "Ancestor",
  employer: "Employee",
  employee: "Employer",
  // Gendered kinship singles flip to the gender-neutral reciprocal rather
  // than guessing the other person's gender.
  father: "Child",
  mother: "Child",
  son: "Parent",
  daughter: "Parent",
  brother: "Sibling",
  sister: "Sibling",
  uncle: "Nephew / Niece",
  aunt: "Nephew / Niece",
  nephew: "Aunt / Uncle",
  niece: "Aunt / Uncle",
  grandfather: "Grandchild",
  grandmother: "Grandchild",
  grandson: "Grandparent",
  granddaughter: "Grandparent",
};

/** Label for the same pair seen from the other endpoint. */
export function reciprocalRelationType(relationType: string): string {
  const t = (relationType || "").trim();
  if (!t) return t;
  const parts = t.split("/").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) return `${parts[1]} / ${parts[0]}`;
  return RECIPROCAL[t.toLowerCase()] ?? t;
}

/**
 * Relation chips for `selectedId`'s side of an edge: its own outgoing rows
 * when present (Unknown dropped if a real type exists in that direction),
 * otherwise the reciprocal of the primary type.
 */
export function relationTypesFor(
  edge: DirectionalEdge,
  selectedId: string,
): { type: string; isSensitive: boolean }[] {
  const all = edge.relationTypes?.length
    ? edge.relationTypes
    : [{ type: edge.relationType, isSensitive: edge.isSensitive, source: edge.source, target: edge.target }];
  const outgoing = all.filter((r) => r.source === selectedId);
  const incoming = all.filter((r) => r.source !== selectedId);
  const knownOutgoing = outgoing.filter((r) => !isUnknownRelation(r.type));
  if (knownOutgoing.length > 0) {
    return knownOutgoing.map(({ type, isSensitive }) => ({ type, isSensitive }));
  }

  // No known outgoing row for the selected node: read the partner's rows from
  // this side instead of falling back to a bare "Unknown" placeholder.
  const incomingReciprocal = incoming.map((r) => ({
    type: reciprocalRelationType(r.type),
    isSensitive: r.isSensitive,
  }));
  const knownIncoming = incomingReciprocal.filter((r) => !isUnknownRelation(r.type));
  const dedupe = (rows: { type: string; isSensitive: boolean }[]) => {
    const seen = new Set<string>();
    return rows.filter((r) => {
      const key = `${r.type}\u0000${r.isSensitive}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  if (knownIncoming.length > 0) return dedupe(knownIncoming);
  if (outgoing.length > 0) return outgoing.map(({ type, isSensitive }) => ({ type, isSensitive }));
  if (incomingReciprocal.length > 0) return dedupe(incomingReciprocal);
  return [{ type: edge.relationType, isSensitive: edge.isSensitive }];
}

/**
 * Single-label view of an edge from `selectedId`: flipped=true means the
 * arrow must point selected→partner. Highlighted edges always read outward
 * from the selected node, even when the reciprocal label is symmetric
 * ("Ally" stays "Ally", but the arrow turns around).
 */
export function relationViewFor(
  edge: DirectionalEdge,
  selectedId: string,
): { label: string; flipped: boolean; isSensitive: boolean } {
  const types = relationTypesFor(edge, selectedId);
  const flipped = edge.target === selectedId;
  const primary = types[0];
  return {
    label: primary?.type ?? edge.relationType,
    flipped,
    isSensitive: primary?.isSensitive ?? edge.isSensitive,
  };
}
