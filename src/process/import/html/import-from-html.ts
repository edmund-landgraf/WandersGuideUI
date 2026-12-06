import { fetchContentPackage } from '@content/content-store';
import { getFileContents } from '@import/json/import-from-json';
import { hideNotification, showNotification } from '@mantine/notifications';
import { makeRequest } from '@requests/request-manager';
import { Character } from '@schemas/content';
import { inventoryFromParsedFriendly, parseWgFriendlyInventoryHtml } from './parse-wg-friendly-inventory';

export default async function importFromHtml(file: File) {
  showNotification({
    id: `importing-${file.name}`,
    title: `Importing inventory`,
    message: 'Reading a local HTML copy and looking up items in the catalog…',
    autoClose: false,
    withCloseButton: false,
    loading: true,
  });

  try {
    const html = await getFileContents(file);
    const parsed = parseWgFriendlyInventoryHtml(html);
    if (parsed.items.length === 0) {
      throw new Error('No inventory items found in that HTML.');
    }
    const pack = await fetchContentPackage('ALL-PUBLIC');
    const inventory = inventoryFromParsedFriendly(parsed, pack.items);
    if (inventory.items.length === 0) {
      throw new Error('None of the HTML item names matched the catalog.');
    }
    const name = parsed.name || file.name.replace(/\.[^.]+$/, '') || 'Imported Wanderer';
    const character = await makeRequest<Character>('create-character', {
      name,
      level: 1,
      inventory,
    });
    hideNotification(`importing-${file.name}`);
    if (character) {
      showNotification({
        title: 'Success',
        message: `Imported "${character.name}" with ${inventory.items.length} catalog item${inventory.items.length === 1 ? '' : 's'}.`,
        autoClose: 3000,
      });
    }
    return character;
  } catch (error) {
    hideNotification(`importing-${file.name}`);
    showNotification({
      title: 'Import failed',
      message: error instanceof Error ? error.message : 'Could not import inventory from HTML',
      color: 'red',
      autoClose: false,
    });
    return null;
  }
}
