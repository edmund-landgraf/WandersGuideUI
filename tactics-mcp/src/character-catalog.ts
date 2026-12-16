import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import { applyCharacterWrite, listCharacterChoices, type OpenChoice } from "./character-choices.js";
import { planPick, planPicks, selectionsOf, withSelections } from "./character-choose.js";
import { asRow, guardOf, invokeFunction, type CharacterRow, type InvokeResult } from "./character-client.js";
import { applyResourcePools, computeResourcePools } from "./character-resources.js";

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
/** Upper bound for one choose_many call. Aragorn needed 33 picks in total. */
const MAX_PICKS = 50;

const KINDS = {
  class: "find-class",
  ancestry: "find-ancestry",
  background: "find-background",
  "class-archetype": "find-class-archetype",
  archetype: "find-archetype",
  "versatile-heritage": "find-versatile-heritage",
  "ability-block": "find-ability-block",
  spell: "find-spell",
  item: "find-item",
  language: "find-language",
  trait: "find-trait",
  "content-source": "find-content-source",
} as const;

type Kind = keyof typeof KINDS;

export function textResult(text: string, structuredContent: Record<string, unknown>, isError = false) {
  return {
    isError: isError || undefined,
    content: [{ type: "text" as const, text: `${text}\n${JSON.stringify(structuredContent)}` }],
    structuredContent,
  };
}

export function fail(result: Extract<InvokeResult, { ok: false }>) {
  return textResult(result.saveOutcome === "unknown" ? `${result.message} Save outcome unknown; reload the character and open choices before retrying.` : result.message, {
    code: result.code,
    retryable: result.retryable === true || result.code === "CONFLICT",
    ...(result.data ? { data: result.data } : {}),
    ...(result.requestId ? { requestId: result.requestId } : {}),
    ...(result.saveOutcome ? { saveOutcome: result.saveOutcome, requiresReload: true } : {}),
  }, true);
}

export function thrown(error: unknown) {
  const message = error instanceof Error ? error.message : "Character operations failed.";
  return textResult(message, { code: "INTERNAL_ERROR", retryable: true }, true);
}

const SAVE_FIELDS = [
  "name", "level", "experience", "hp_current", "hp_temp", "hero_points", "stamina_current", "resolve_current",
  "inventory", "notes", "details", "roll_history", "custom_operations", "meta_data", "options", "variants",
  "content_sources", "operation_data", "spells", "companions",
] as const;

function savePatch(row: CharacterRow) {
  const patch: Record<string, unknown> = {};
  for (const key of SAVE_FIELDS) {
    if (key in row) patch[key] = row[key];
  }
  return patch;
}

function shorten(value: unknown, full: boolean): unknown {
  if (full) return value;
  if (typeof value === "string") return value.length > 240 ? `${value.slice(0, 240)}…` : value;
  if (Array.isArray(value)) return value.map((item) => shorten(item, false));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = shorten(item, false);
    return out;
  }
  return value;
}

function named(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" ? name : null;
}

function storedUrl(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

export function summary(row: CharacterRow) {
  const details = (row.details as Record<string, unknown> | undefined) ?? {};
  const sources = (row.content_sources as { enabled?: unknown } | undefined)?.enabled;
  return {
    id: row.id,
    name: row.name ?? null,
    level: row.level ?? null,
    books: Array.isArray(sources) ? sources : [],
    ancestry: named(details.ancestry),
    background: named(details.background),
    className: named(details.class),
    className2: named(details.class_2),
    dualClass: (row.variants as { dual_class?: unknown } | undefined)?.dual_class === true,
    image_url: storedUrl(details.image_url),
    background_image_url: storedUrl(details.background_image_url),
    visibility: (row.options as { is_public?: unknown } | undefined)?.is_public === true ? "public" : "private",
    updated_at: row.updated_at ?? null,
  };
}

// find-character is owner-scoped. When the row still carries another user_id, refuse the write.
export function ownerGuard(row: CharacterRow, userId: string) {
  const owner = row.user_id;
  if (typeof owner !== "string" || !owner.trim()) return null;
  if (owner.trim().toLowerCase() === userId.trim().toLowerCase()) return null;
  return { ok: false as const, code: "CHARACTER_FORBIDDEN" as const, message: "Only the character owner can write this character." };
}

export async function loadRow(userId: string, id: number) {
  const found = await invokeFunction(userId, "find-character", { id });
  if (!found.ok) return found;
  const blocked = guardOf(found.data);
  if (blocked) return blocked;
  const row = asRow(found.data);
  if (!row) return { ok: false as const, code: "NOT_FOUND", message: "Character not found." };
  return { ok: true as const, data: row };
}

export async function saveRow(userId: string, row: CharacterRow, patch: Record<string, unknown>) {
  const forbidden = ownerGuard(row, userId);
  if (forbidden) return forbidden;
  const expected = typeof row.updated_at === "string" ? row.updated_at : undefined;
  const saved = await invokeFunction(userId, "update-character", {
    id: row.id,
    ...patch,
    ...(expected ? { expected_updated_at: expected } : {}),
  });
  if (!saved.ok) return saved;
  const blocked = guardOf(saved.data);
  if (blocked) return blocked;
  const next = asRow(Array.isArray(saved.data) ? saved.data[0] : saved.data) ?? row;
  return { ok: true as const, data: next };
}

function dropSelections(selections: unknown, prefixes: string[]) {
  const next = selections && typeof selections === "object" ? { ...(selections as Record<string, string>) } : {};
  for (const key of Object.keys(next)) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) delete next[key];
  }
  return next;
}

export function enabledIds(row: CharacterRow) {
  const sources = (row.content_sources as { enabled?: unknown } | undefined)?.enabled;
  return Array.isArray(sources) ? sources.filter((id): id is number => typeof id === "number") : [];
}

/** Ancestry and background records live in Common Core. The character sheet always includes that book. */
export function booksForKind(kind: string, enabled: number[]) {
  if (kind === "ancestry" || kind === "background") return [...new Set([3, ...enabled])];
  return enabled;
}

export function registerCharacterCatalog(server: McpServer, userId: () => string) {
  server.registerTool(
    "create_character",
    {
      title: "Create character",
      description: "Creates a character row with create-character. Returns id and updated_at.",
      annotations: writes,
      inputSchema: { name: z.string().optional(), level: z.number().int().min(1).max(20).optional() },
    },
    async (args) => {
      const created = await invokeFunction(userId(), "create-character", {
        name: args.name,
        level: args.level ?? 1,
        meta_data: { reset_hp: true },
        details: {},
      });
      if (!created.ok) return fail(created);
      const row = asRow(created.data);
      if (!row) return textResult("create-character did not return a character.", { code: "INTERNAL_ERROR", retryable: false }, true);
      return textResult(String(row.name ?? "Character"), shorten(summary(row), false) as Record<string, unknown>);
    },
  );

  server.registerTool(
    "get_character_row",
    {
      title: "Character row",
      description: "Reads a character with find-character. The encounter tool get_character is a different call. full returns the row.",
      annotations: readOnly,
      inputSchema: {
        id: z.number().int().optional(),
        user_id: z.string().optional(),
        campaignId: z.number().int().optional(),
        full: z.boolean().optional(),
      },
    },
    async (args) => {
      const body: Record<string, unknown> = {};
      if (args.id !== undefined) body.id = args.id;
      if (args.user_id) body.user_id = args.user_id;
      if (args.campaignId !== undefined) body.campaign_id = args.campaignId;
      if (!Object.keys(body).length) return textResult("Pass id, user_id, or campaignId.", { code: "VALIDATION_ERROR", retryable: false }, true);
      const found = await invokeFunction(userId(), "find-character", body);
      if (!found.ok) return fail(found);
      if (Array.isArray(found.data)) {
        const rows = found.data.map((item) => asRow(item)).filter((item): item is CharacterRow => item !== null).map(summary);
        return textResult(`${rows.length} characters`, { characters: shorten(rows, Boolean(args.full)) });
      }
      const row = asRow(found.data);
      if (!row) return textResult("Character not found.", { code: "NOT_FOUND", retryable: false }, true);
      const payload = args.full ? { ...summary(row), character: shorten(row, true) } : summary(row);
      return textResult(String(row.name ?? "Character"), payload as Record<string, unknown>);
    },
  );

  server.registerTool(
    "set_books",
    {
      title: "Enabled books",
      description: "Adds or removes content source ids on content_sources.enabled and saves with expected_updated_at. Later catalog calls use this list.",
      annotations: writes,
      inputSchema: {
        characterId: z.number().int(),
        add: z.array(z.number().int()).optional(),
        remove: z.array(z.number().int()).optional(),
      },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      const current = new Set(enabledIds(loaded.data));
      for (const id of args.add ?? []) current.add(id);
      for (const id of args.remove ?? []) current.delete(id);
      const sources = { ...((loaded.data.content_sources as Record<string, unknown> | undefined) ?? {}), enabled: [...current] };
      const saved = await saveRow(userId(), loaded.data, { content_sources: sources });
      if (!saved.ok) return fail(saved);
      return textResult("Books saved", summary(saved.data));
    },
  );

  server.registerTool(
    "list_options",
    {
      title: "Catalog options",
      description: "One catalog read. kind selects the find-* function. content_sources defaults to the character's enabled books.",
      annotations: readOnly,
      inputSchema: {
        kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]),
        characterId: z.number().int().optional(),
        content_sources: z.array(z.number().int()).optional(),
        id: z.number().int().optional(),
        name: z.string().optional(),
        full: z.boolean().optional(),
      },
    },
    async (args) => {
      let sources = args.content_sources;
      if (!sources && args.characterId !== undefined) {
        const loaded = await loadRow(userId(), args.characterId);
        if (!loaded.ok) return fail(loaded);
        sources = booksForKind(args.kind, enabledIds(loaded.data));
      }
      const body: Record<string, unknown> = {};
      if (sources) body.content_sources = sources;
      if (args.id !== undefined) body.id = args.id;
      if (args.name) body.name = args.name;
      const found = await invokeFunction(userId(), KINDS[args.kind], body);
      if (!found.ok) return fail(found);
      const rows = Array.isArray(found.data) ? found.data : found.data ? [found.data] : [];
      const options = rows.filter((item): item is Record<string, unknown> => !!item && typeof item === "object").map((item) => ({
        id: item.id ?? null,
        name: typeof item.name === "string" ? item.name : null,
        traits: Array.isArray(item.traits) ? item.traits : [],
        ...(args.full ? { record: shorten(item, true) } : {}),
      }));
      return textResult(`${options.length} ${args.kind}`, { options: shorten(options, Boolean(args.full)) as Record<string, unknown>[] });
    },
  );

  server.registerTool(
    "set_variant",
    {
      title: "Character variant",
      description: "Writes variants.dual_class. When dual_class is turned off, clears details.class_2, details.class_archetype_2, and class-2_ selections, then reruns character operations.",
      annotations: writes,
      inputSchema: {
        characterId: z.number().int(),
        key: z.enum(["dual_class"]),
        enabled: z.boolean(),
      },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      const variants = { ...((loaded.data.variants as Record<string, unknown> | undefined) ?? {}), dual_class: args.enabled };
      const details = { ...((loaded.data.details as Record<string, unknown> | undefined) ?? {}) };
      const operation = (loaded.data.operation_data as Record<string, unknown> | undefined) ?? {};
      let selections = operation.selections;
      if (!args.enabled) {
        details.class_2 = undefined;
        details.class_archetype_2 = undefined;
        selections = dropSelections(selections, ["class-2_"]);
      }
      let drafted: CharacterRow;
      try {
        drafted = await applyCharacterWrite({ ...loaded.data, details, variants, operation_data: { ...operation, selections } });
      } catch (error) {
        return thrown(error);
      }
      const saved = await saveRow(userId(), loaded.data, savePatch(drafted));
      if (!saved.ok) return fail(saved);
      return textResult(args.enabled ? "Dual class on" : "Dual class off", summary(saved.data));
    },
  );

  server.registerTool(
    "set_identity",
    {
      title: "Ancestry, background, or class",
      description: "Writes details.ancestry, details.background, details.class, or details.class_2 from a list_options id, clears the child selection keys the builder clears, and reruns character operations. slot class_2 requires variants.dual_class; call set_variant first.",
      annotations: writes,
      inputSchema: {
        characterId: z.number().int(),
        slot: z.enum(["ancestry", "background", "class", "class_2"]),
        optionId: z.number().int(),
      },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      if (args.slot === "class_2" && (loaded.data.variants as { dual_class?: unknown } | undefined)?.dual_class !== true) {
        return textResult("Turn on dual class with set_variant before setting class_2.", { code: "VALIDATION_ERROR", retryable: false }, true);
      }
      const kind = args.slot === "class" || args.slot === "class_2" ? "class" : args.slot;
      const sources = booksForKind(kind, enabledIds(loaded.data));
      const found = await invokeFunction(userId(), KINDS[kind], { id: args.optionId, content_sources: sources });
      if (!found.ok) return fail(found);
      const option = Array.isArray(found.data) ? found.data[0] : found.data;
      if (!option || typeof option !== "object") return textResult("Option not found in the character's books.", { code: "NOT_FOUND", retryable: false }, true);
      const sourceId = (option as { content_source_id?: unknown }).content_source_id;
      const allowedSources = new Set(sources);
      const returnedId = (option as { id?: unknown }).id;
      const inBooks = typeof sourceId === "number"
        ? allowedSources.has(sourceId)
        : returnedId === args.optionId;
      if (!inBooks) {
        return textResult("Option not found in the character's books.", { code: "NOT_IN_BOOKS", retryable: false, content_source_id: typeof sourceId === "number" ? sourceId : null }, true);
      }
      const details = { ...((loaded.data.details as Record<string, unknown> | undefined) ?? {}) };
      const operation = (loaded.data.operation_data as Record<string, unknown> | undefined) ?? {};
      let selections = operation.selections;
      if (args.slot === "ancestry") {
        details.ancestry = option;
        selections = dropSelections(selections, ["ancestry"]);
      } else if (args.slot === "background") {
        details.background = option;
        selections = dropSelections(selections, ["background"]);
      } else if (args.slot === "class_2") {
        details.class_2 = option;
        details.class_archetype_2 = undefined;
        selections = dropSelections(selections, ["class-2_"]);
      } else {
        details.class = option;
        details.class_archetype = undefined;
        selections = dropSelections(selections, ["class_", "class-feature"]);
      }
      let drafted: CharacterRow;
      try {
        drafted = await applyCharacterWrite({ ...loaded.data, details, operation_data: { ...operation, selections } });
      } catch (error) {
        return thrown(error);
      }
      const saved = await saveRow(userId(), loaded.data, savePatch(drafted));
      if (!saved.ok) return fail(saved);
      return textResult("Identity saved", summary(saved.data));
    },
  );

  server.registerTool(
    "list_open_choices",
    {
      title: "Open builder choices",
      description: "Runs character operations and returns unfilled selects: stored selection key, kind, remaining, already, and legal options. Pass that key to choose_many (batch the picks you can decide now) or choose.",
      annotations: readOnly,
      inputSchema: { characterId: z.number().int() },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      let choices: OpenChoice[];
      try {
        choices = await listCharacterChoices(loaded.data, userId());
      } catch (error) {
        return thrown(error);
      }
      return textResult(`${choices.length} open choices`, { id: loaded.data.id, updated_at: loaded.data.updated_at ?? null, choices });
    },
  );

  server.registerTool(
    "choose",
    {
      title: "Record a builder choice",
      description: "Writes or changes one option id in a selection key, reruns character operations, reopens dependent choices, and saves the builder fields. An id that is not legal for that choice is rejected before the save. When you already know several picks, call choose_many once instead of choose repeatedly.",
      annotations: writes,
      inputSchema: {
        characterId: z.number().int(),
        choiceId: z.string(),
        optionId: z.string(),
      },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      const list = (character: CharacterRow) => listCharacterChoices(character, userId());
      const planned = await planPick(loaded.data, selectionsOf(loaded.data), args, list);
      // Same messages and codes as before: NOT_FOUND / VALIDATION_ERROR (not retryable), INTERNAL_ERROR (retryable).
      if (!planned.ok) return textResult(planned.message, { code: planned.code, retryable: planned.retryable }, true);
      let drafted: CharacterRow;
      try {
        drafted = await applyCharacterWrite(withSelections(loaded.data, planned.selections));
      } catch (error) {
        return thrown(error);
      }
      const saved = await saveRow(userId(), loaded.data, savePatch(drafted));
      if (!saved.ok) return fail(saved);
      return textResult("Choice saved", { ...summary(saved.data), choiceId: args.choiceId, optionId: args.optionId });
    },
  );

  server.registerTool(
    "choose_many",
    {
      title: "Record several builder choices",
      description: [
        "Batch version of choose: applies an ordered list of { choiceId, optionId } picks to one character in a single call and saves once.",
        "Guidance, not a rule; you decide the grouping: batch every pick you can already decide from the open list into one call.",
        "Start a new batch only when the next picks depend on choices the previous batch opened (a class feat's sub-choices, skill increases after training). A level-5 build typically takes about 5-7 batches.",
        "Use the openChoices this returns instead of calling list_open_choices again. Use choose for a one-off correction.",
        "Picks run in order against the character as updated by the earlier picks, so a later pick may answer a dependent choice an earlier pick opened. Each pick is validated exactly like choose.",
        "Default (atomic false): legal picks are saved and illegal ones are reported per pick with a code and reason; a failed pick changes nothing. atomic true saves nothing unless every pick is legal; use it only when the picks must succeed together.",
        "Returns per-pick results, applied/failed counts, the saved row summary, and the remaining open choices (same shape as list_open_choices).",
        "If update-character drops after commit, choose_many read-backs once with find-character and returns saved=true when every field in the intended patch matches; it never replays an ambiguous write.",
        "If a save stays unconfirmed (saveOutcome=unknown), reload with list_open_choices before retrying; do not assume the write failed or replay the batch blindly.",
      ].join(" "),
      annotations: writes,
      inputSchema: {
        characterId: z.number().int(),
        picks: z.array(z.object({ choiceId: z.string(), optionId: z.string() })).max(MAX_PICKS),
        atomic: z.boolean().optional(),
      },
    },
    async (args) => {
      if (args.picks.length === 0) {
        return textResult("picks is empty. Pass at least one { choiceId, optionId }.", { code: "VALIDATION_ERROR", retryable: false }, true);
      }
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      // Refuse before running the builder rather than after, so a non-owner gets no work done.
      const forbidden = ownerGuard(loaded.data, userId());
      if (forbidden) return fail(forbidden);
      const list = (character: CharacterRow) => listCharacterChoices(character, userId());
      const planned = await planPicks(loaded.data, args.picks, list);
      const atomic = args.atomic === true;
      const base = { id: loaded.data.id, atomic, applied: planned.applied, failed: planned.failed, results: planned.results };
      if (planned.applied === 0 || (atomic && planned.failed > 0)) {
        const retryable = planned.results.some((result) => result.status === "error" && result.retryable);
        const why = planned.applied === 0
          ? (retryable ? "A pick could not be checked" : "No pick was legal")
          : "atomic is true and a pick failed";
        return textResult(`${why}; nothing was saved.`, {
          ...base,
          applied: 0,
          results: planned.results.map((result) => (result.status === "applied" ? { ...result, status: "not_saved" as const } : result)),
          saved: false,
          code: retryable ? "INTERNAL_ERROR" : "VALIDATION_ERROR",
          retryable,
        }, true);
      }
      let drafted: CharacterRow;
      try {
        drafted = await applyCharacterWrite(withSelections(loaded.data, planned.selections));
      } catch (error) {
        return thrown(error);
      }
      const patch = savePatch(drafted);
      let saved = await saveRow(userId(), loaded.data, patch);
      if (!saved.ok && saved.saveOutcome === "unknown") {
        // A lost response does not tell us whether update-character committed. Read
        // the row once and accept only an owner-scoped exact match for every field
        // this operation intended to write; never replay an ambiguous write.
        const current = await loadRow(userId(), args.characterId);
        if (current.ok && !ownerGuard(current.data, userId()) && Object.entries(patch).every(([key, value]) =>
          isDeepStrictEqual(current.data[key], value),
        )) {
          saved = current;
        }
      }
      if (!saved.ok) return fail(saved);
      let openChoices: OpenChoice[] | null = null;
      let openChoicesError: string | null = null;
      try {
        openChoices = await listCharacterChoices(saved.data, userId());
      } catch (error) {
        openChoicesError = error instanceof Error ? error.message : "Character operations failed.";
      }
      const text = `${planned.applied} of ${args.picks.length} picks saved${planned.failed ? `, ${planned.failed} failed` : ""}`;
      return textResult(text, {
        ...base,
        saved: true,
        character: summary(saved.data),
        openChoices,
        ...(openChoicesError ? { openChoicesError } : {}),
      });
    },
  );

  server.registerTool(
    "initialize_character",
    {
      title: "Fill HP and focus",
      description: "Sets current HP and focus points to the calculated maximum for a character the caller owns. Call this after a new character's builder choices are finished; create_character leaves hp_current at 1, focus_point_current at 0, and meta_data.reset_hp true. choose, choose_many, and set_identity do not change those values. Without rest, a character whose reset_hp is already false is left unchanged, including one that is at 1 HP with no focus left. rest true refills an already-played character. A successful fill sets reset_hp false.",
      annotations: writes,
      inputSchema: {
        characterId: z.number().int(),
        rest: z.boolean().optional(),
      },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      const forbidden = ownerGuard(loaded.data, userId());
      if (forbidden) return fail(forbidden);
      let pools;
      try {
        pools = await computeResourcePools(loaded.data);
      } catch (error) {
        return thrown(error);
      }
      if (!Number.isFinite(pools.maxHp) || pools.maxHp < 1) {
        return textResult("Hit points are not calculated yet.", { code: "NOT_READY", retryable: false, maxHp: pools.maxHp, maxFocus: pools.maxFocus }, true);
      }
      const filled = applyResourcePools(loaded.data, pools, args.rest === true);
      const spells = filled.character.spells as { focus_point_current?: number };
      const report = {
        ...summary(filled.character),
        hp_current: filled.character.hp_current,
        focus_point_current: spells.focus_point_current ?? 0,
        maxHp: pools.maxHp,
        maxFocus: pools.maxFocus,
        reason: filled.reason,
      };
      if (!filled.changed) {
        return textResult("Current HP and focus were kept. Pass rest true to refill them.", report);
      }
      const saved = await saveRow(userId(), loaded.data, savePatch(filled.character));
      if (!saved.ok) return fail(saved);
      return textResult(filled.reason === "rest" ? "Character refilled" : "Character initialized", {
        ...report,
        updated_at: saved.data.updated_at ?? null,
      });
    },
  );

  server.registerTool(
    "set_character_visibility",
    {
      title: "Public or private character",
      description: "Sets options.is_public for a character the caller owns. visibility public makes the sheet viewable by anyone with the sheet link. visibility private keeps it to the owner and campaign. Other options keys are kept.",
      annotations: writes,
      inputSchema: {
        characterId: z.number().int(),
        visibility: z.enum(["public", "private"]),
      },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      const current = loaded.data.options && typeof loaded.data.options === "object"
        ? { ...(loaded.data.options as Record<string, unknown>) }
        : {};
      const saved = await saveRow(userId(), loaded.data, { options: { ...current, is_public: args.visibility === "public" } });
      if (!saved.ok) return fail(saved);
      return textResult(args.visibility === "public" ? "Character is public" : "Character is private", summary(saved.data));
    },
  );

  server.registerTool(
    "delete_character",
    {
      title: "Delete character",
      description: "Deletes a character the caller owns by posting { id, type: character } to delete-content. Another user's user_id is CHARACTER_FORBIDDEN and nothing is deleted.",
      annotations: writes,
      inputSchema: { characterId: z.number().int() },
    },
    async (args) => {
      const loaded = await loadRow(userId(), args.characterId);
      if (!loaded.ok) return fail(loaded);
      const forbidden = ownerGuard(loaded.data, userId());
      if (forbidden) return fail(forbidden);
      const deleted = await invokeFunction(userId(), "delete-content", { id: loaded.data.id, type: "character" });
      if (!deleted.ok) return fail(deleted);
      return textResult("Character deleted", { id: args.characterId });
    },
  );
}

export type { OpenChoice };
