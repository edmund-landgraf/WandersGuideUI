import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerCatalog } from "./catalog.js";
import { registerHomebrew } from "./homebrew-catalog.js";
import { registerShops } from "./shops-tools.js";

export const TACTICS_MCP_VERSION = "1.6.0";
export const TACTICS_MCP_NAME = "wgui-tactics";
export const TACTICS_MCP_DESCRIPTION = "Characters, encounters, and shops for Wanderer's Guide. Includes Foundry equipment lookup, list_shops, get_shop, search_shop_catalog, and create_shop.";

/** Sent to clients at initialize. Guidance only: no tool behaves differently because of it. */
export const TACTICS_MCP_INSTRUCTIONS = [
  "Shops are one shop type with source filters: wanderers-guide, pf2e, and foundry. Use search_foundry_shop_items to discover Foundry mappings, then create_shop or set_shop_stock with sources/items using source=foundry. create_foundry_shop saves a shop whose stock is exactly those wgIds. Foundry is not a separate shop type or endpoint.",
  "Shop source selection is authoritative: do not mix in items outside the selected sources. A Foundry result's wgId is the item id to use with source=foundry.",
  "add_shop_item accepts items[] to append many catalog refs in one call. set_shop_stock replaces the whole inventory.",
  "Start with get_profile; treat returned ids as authoritative.",
  "Character build: create_character, optional set_books, list_options for ancestry/background/class, set_identity for each, optional set_variant dual_class then set_identity slot class_2, list_open_choices, then choose_many, then spells (list_spell_options, add_spell or set_spells), gear (list_options kind=item, add_inventory_item), initialize_character so a finished character starts at full HP and focus, and export_character to check.",
  "Builder choices (guidance; you decide the grouping): batch every pick you can already decide from the open list into one choose_many call, and reuse the openChoices it returns instead of calling list_open_choices again.",
  "Start a new batch only when picks depend on choices the last batch opened (a class feat's sub-choices, skill increases after training); a level-5 build typically takes about 5-7 batches.",
  "Use atomic only when the picks must succeed together, and choose for one-off fixes.",
  "Full guide: tactics-mcp/docs/mcp-client-guide.md (Part C).",
].join("\n");

const READ_TOOLS = new Set([
  "get_profile",
  "list_encounters",
  "get_encounter",
  "list_pcs",
  "list_combatants",
  "list_roster_edges",
  "get_round_log",
  "get_dice_log",
  "get_stat_block",
  "list_ability_groups",
  "get_abilities",
  "get_feats",
  "get_class_features",
  "get_skills",
  "get_spells",
  "get_character",
  "get_character_notes",
  "get_character_info",
  "get_monster",
  "get_campaign_owner_contacts",
  "list_campaigns",
  "get_campaign",
  "get_campaign_notes",
  "list_campaign_characters",
  "export_character",
  "get_character_row",
  "list_options",
  "list_open_choices",
  "list_spell_options",
  "list_companions",
  "convert_coins",
  "wgui_ext_hb_find_content_source",
  "wgui_ext_hb_find_trait",
  "wgui_ext_hb_find_ability_block",
  "wgui_ext_hb_find_ancestry",
  "wgui_ext_hb_find_background",
  "wgui_ext_hb_find_class",
  "wgui_ext_hb_find_archetype",
  "wgui_ext_hb_find_versatile_heritage",
  "wgui_ext_hb_find_class_archetype",
  "wgui_ext_hb_find_item",
  "wgui_ext_hb_find_language",
  "wgui_ext_hb_find_creature",
  "wgui_ext_hb_find_spell",
  "wgui_ext_hb_find_content_update",
  "wgui_ext_hb_get_content_source_stats",
  "list_shops",
  "get_shop",
  "get_published_shop",
  "search_shop_catalog",
  "search_foundry_shop_items",
]);

const WRITE_TOOLS = new Set([
  "ensure_public_user",
  "join_campaign",
  "create_campaign",
  "update_campaign",
  "patch_campaign_notes",
  "add_campaign_note",
  "create_encounter",
  "update_encounter",
  "set_encounter_campaign",
  "patch_encounter_dice",
  "add_encounter_combatant",
  "remove_encounter_combatant",
  "patch_encounter_combatant",
  "roll_initiative",
  "create_character",
  "set_books",
  "set_identity",
  "set_variant",
  "choose",
  "choose_many",
  "add_spell",
  "remove_spell",
  "set_spells",
  "add_inventory_item",
  "remove_inventory_item",
  "set_inventory_item",
  "upload_image",
  "set_character_art",
  "set_character_info",
  "set_character_notes",
  "set_character_visibility",
  "add_character_note",
  "edit_character_note",
  "rename_character_note",
  "delete_character_note",
  "set_campaign_art",
  "add_companion",
  "update_companion",
  "remove_companion",
  "give_money",
  "initialize_character",
  "take_money",
  "delete_character",
  "wgui_ext_hb_create_content_source",
  "wgui_ext_hb_create_trait",
  "wgui_ext_hb_create_ability_block",
  "wgui_ext_hb_create_ancestry",
  "wgui_ext_hb_create_background",
  "wgui_ext_hb_create_class",
  "wgui_ext_hb_create_archetype",
  "wgui_ext_hb_create_versatile_heritage",
  "wgui_ext_hb_create_class_archetype",
  "wgui_ext_hb_create_item",
  "wgui_ext_hb_create_language",
  "wgui_ext_hb_create_creature",
  "wgui_ext_hb_create_spell",
  "wgui_ext_hb_create_content_update",
  "wgui_ext_hb_delete_content",
  "create_shop",
  "create_foundry_shop",
  "create_shop_folder",
  "update_shop",
  "resize_shop",
  "add_shop_item",
  "update_shop_item",
  "remove_shop_item",
  "set_shop_stock",
  "move_shop",
  "delete_shop",
  "publish_shop",
  "unpublish_shop",
]);

export function scopeForTool(name: string) {
  if (WRITE_TOOLS.has(name)) return "write";
  return READ_TOOLS.has(name) ? "read" : null;
}

export function createTacticsMcpServer(userId: () => string, scopes: () => string[], origin: string, allowLocalFiles = false) {
  const server = new McpServer({
    name: TACTICS_MCP_NAME,
    title: "Wanderer's Guide",
    version: TACTICS_MCP_VERSION,
    description: TACTICS_MCP_DESCRIPTION,
    websiteUrl: "https://wgui.wandersguide.site",
    icons: [{ src: `${origin}/icon.png`, mimeType: "image/png", sizes: ["512x512"] }],
  }, { instructions: TACTICS_MCP_INSTRUCTIONS });
  const register = server.registerTool.bind(server);
  server.registerTool = ((name: string, config: unknown, handler: (...args: never[]) => unknown) => {
    return register(name, config as never, (async (...args: never[]) => {
      // Scope is looked up from the resolved tool name before the handler runs.
      const needed = scopeForTool(name);
      if (!needed || !scopes().includes(needed)) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `MCP token missing scope ${needed ?? "unknown"} for ${name}.` }],
          structuredContent: { code: "AUTH_REQUIRED", scope: needed, retryable: false },
        };
      }
      return handler(...args);
    }) as never);
  }) as typeof server.registerTool;

  registerShops(server, userId);
  registerCatalog(server, userId, allowLocalFiles);
  registerHomebrew(server, userId);
  return server;
}
