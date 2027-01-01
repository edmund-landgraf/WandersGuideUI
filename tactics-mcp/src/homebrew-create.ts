/** Fields each create-* edge function actually upserts (wanderers-guide handlers). */
export const CREATE_COLUMNS: Record<string, readonly string[]> = {
  "content-source": ["id", "name", "foundry_id", "url", "description", "operations", "contact_info", "artwork_url", "require_key", "keys", "is_published", "required_content_sources"],
  trait: ["id", "name", "description", "meta_data", "content_source_id"],
  "ability-block": ["id", "operations", "name", "actions", "level", "rarity", "availability", "prerequisites", "frequency", "cost", "trigger", "requirements", "access", "description", "special", "type", "meta_data", "traits", "content_source_id"],
  ancestry: ["id", "name", "rarity", "description", "operations", "artwork_url", "trait_id", "content_source_id"],
  background: ["id", "name", "rarity", "description", "operations", "content_source_id"],
  class: ["id", "name", "rarity", "description", "operations", "skill_training_base", "artwork_url", "content_source_id", "trait_id"],
  archetype: ["id", "name", "rarity", "description", "content_source_id", "trait_id", "dedication_feat_id"],
  "versatile-heritage": ["id", "name", "rarity", "description", "artwork_url", "content_source_id", "trait_id", "heritage_id"],
  "class-archetype": ["id", "name", "description", "content_source_id", "class_id", "dedication_feat_id"],
  item: ["id", "name", "price", "bulk", "level", "rarity", "availability", "traits", "description", "group", "hands", "size", "craft_requirements", "usage", "meta_data", "operations", "content_source_id"],
  language: ["id", "name", "speakers", "script", "description", "content_source_id", "rarity"],
  creature: ["id", "name", "level", "rarity", "size", "traits", "description", "gallery_order", "artwork_url", "content_source_id", "ability_bonuses", "skill_bonuses", "family_id", "meta_data", "details", "operations_added", "operations_removed"],
  spell: ["id", "name", "rank", "traditions", "rarity", "cast", "availability", "traits", "defense", "cost", "trigger", "requirements", "range", "area", "targets", "duration", "description", "heightened", "meta_data", "content_source_id"],
};

const STRIP_ALWAYS = new Set(["created_at", "updated_at", "uuid", "search_tsv", "version"]);

export const CONTENT_UPDATE_TYPES = [
  "trait",
  "item",
  "spell",
  "class",
  "archetype",
  "versatile-heritage",
  "class-archetype",
  "ability-block",
  "creature",
  "ancestry",
  "background",
  "language",
  "content-source",
] as const;

export const CONTENT_UPDATE_ACTIONS = ["UPDATE", "CREATE", "DELETE"] as const;

export type ContentUpdateType = (typeof CONTENT_UPDATE_TYPES)[number];
export type ContentUpdateAction = (typeof CONTENT_UPDATE_ACTIONS)[number];

export function isContentUpdateType(value: string): value is ContentUpdateType {
  return (CONTENT_UPDATE_TYPES as readonly string[]).includes(value);
}

export function isContentUpdateAction(value: string): value is ContentUpdateAction {
  return (CONTENT_UPDATE_ACTIONS as readonly string[]).includes(value);
}

/** Drop server-owned keys and columns the matching create-* handler ignores. */
export function sanitizeCreateRecord(slug: string, record: Record<string, unknown>): Record<string, unknown> {
  const allowed = CREATE_COLUMNS[slug];
  const out: Record<string, unknown> = {};
  const keys = allowed ?? Object.keys(record);
  for (const key of keys) {
    if (STRIP_ALWAYS.has(key)) continue;
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const value = record[key];
    if (value === undefined) continue;
    if (key === "id" && (value === -1 || value === null || value === 0)) continue;
    out[key] = value;
  }
  return out;
}

export function createReturnedNoRow(body: Record<string, unknown>, data: unknown): boolean {
  const id = body.id;
  const updating = typeof id === "number" && id > 0;
  if (updating) return false;
  if (data === true) return false;
  if (data == null) return true;
  if (Array.isArray(data)) return data.length === 0 || data[0] == null;
  if (typeof data === "object" && !("id" in (data as object))) return true;
  return false;
}

export function emptyCreateMessage(fn: string): string {
  if (fn === "create-versatile-heritage") {
    return `${fn} reported success with no row. insertData swallows unique violations (Postgres 23505) as null — often heritage_id already used by another versatile heritage, or a duplicate name/source uuid. Create an ability_block with type "heritage" in this content source and pass that new heritage_id; do not reuse an official heritage_id.`;
  }
  return `${fn} reported success with no row. insertData returns null on unique violations (Postgres 23505, including uuid) instead of an error. Change name/source so the uuid is unique, and omit cloned id/uuid/timestamps.`;
}

export type ContentUpdateValidation =
  | { ok: true; type: ContentUpdateType; action: ContentUpdateAction; data: Record<string, unknown>; content_source_id: number; ref_id?: number }
  | { ok: false; field: string; message: string };

export function validateContentUpdateInput(args: {
  type: string;
  action: string;
  data: unknown;
  content_source_id: unknown;
  ref_id?: unknown;
}): ContentUpdateValidation {
  if (!isContentUpdateType(args.type)) {
    return {
      ok: false,
      field: "type",
      message: `type must be one of: ${CONTENT_UPDATE_TYPES.join(", ")}. Received ${JSON.stringify(args.type)}.`,
    };
  }
  if (!isContentUpdateAction(args.action)) {
    return {
      ok: false,
      field: "action",
      message: `action must be one of: ${CONTENT_UPDATE_ACTIONS.join(", ")}. Received ${JSON.stringify(args.action)}.`,
    };
  }
  if (typeof args.content_source_id !== "number" || !Number.isInteger(args.content_source_id)) {
    return { ok: false, field: "content_source_id", message: "content_source_id must be an integer." };
  }
  if (args.data == null || typeof args.data !== "object" || Array.isArray(args.data)) {
    return { ok: false, field: "data", message: "data must be an object (the proposed content row, not a string or array)." };
  }
  const data = args.data as Record<string, unknown>;
  if (args.action === "CREATE" && (typeof data.name !== "string" || !data.name.trim())) {
    return { ok: false, field: "data.name", message: 'action CREATE requires data.name (non-empty string).' };
  }
  if (args.action === "UPDATE" || args.action === "DELETE") {
    const id = data.id ?? args.ref_id;
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
      return {
        ok: false,
        field: args.ref_id == null ? "data.id" : "ref_id",
        message: `action ${args.action} requires a positive integer ref_id or data.id of the existing row.`,
      };
    }
  }
  const refId = args.ref_id;
  if (refId !== undefined && (typeof refId !== "number" || !Number.isInteger(refId))) {
    return { ok: false, field: "ref_id", message: "ref_id must be an integer when provided." };
  }
  return {
    ok: true,
    type: args.type,
    action: args.action,
    data,
    content_source_id: args.content_source_id,
    ...(typeof refId === "number" ? { ref_id: refId } : {}),
  };
}
