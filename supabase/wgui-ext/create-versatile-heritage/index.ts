// Overlay of wanderers-guide create-versatile-heritage.
// Stock insertData returns null on unique violations (23505) and upsertResponseWrapper
// then reports {status:'success', data:null}. That happens when heritage_id is already
// used (typically an official heritage block) or the name/source uuid collides.
// @ts-ignore
import { serve } from 'std/server';
import {
  connect,
  handleAssociatedTrait,
  upsertData,
  upsertResponseWrapper,
} from '../_shared/helpers.ts';
import type { VersatileHeritage } from '../_shared/content';

serve(async (req: Request) => {
  return await connect(req, async (client, body) => {
    let {
      id,
      name,
      rarity,
      description,
      artwork_url,
      content_source_id,
      version,
      trait_id,
      heritage_id,
    } = body as VersatileHeritage;

    if (typeof name !== 'string' || !name.trim()) {
      return { status: 'fail', data: { code: 'VALIDATION_ERROR', field: 'name', message: 'name is required.' } };
    }
    if (typeof content_source_id !== 'number') {
      return { status: 'fail', data: { code: 'VALIDATION_ERROR', field: 'content_source_id', message: 'content_source_id is required.' } };
    }
    if (typeof heritage_id !== 'number' || heritage_id <= 0) {
      return {
        status: 'fail',
        data: {
          code: 'VALIDATION_ERROR',
          field: 'heritage_id',
          message: 'heritage_id must be an ability_block of type heritage. Create that block in this content source first; do not reuse an official versatile heritage\'s heritage_id.',
        },
      };
    }

    let traitId: number | null = trait_id && trait_id > 0 ? trait_id : null;
    if (!traitId) {
      traitId = await handleAssociatedTrait(
        client,
        id,
        'versatile-heritage',
        name,
        content_source_id
      );
      if (!traitId) {
        return {
          status: 'error',
          message: 'Trait could not be created.',
        };
      }
    }

    const { procedure, result } = await upsertData<VersatileHeritage>(
      client,
      'versatile_heritage',
      {
        id,
        name,
        rarity,
        description,
        trait_id: traitId,
        artwork_url,
        content_source_id,
        version,
        heritage_id,
      }
    );

    if (procedure === 'insert' && (result == null || (typeof result === 'object' && !('id' in (result as object)) && !('status' in (result as object))))) {
      return {
        status: 'error',
        message:
          'create-versatile-heritage inserted no row (unique violation swallowed as null). heritage_id is likely already used by another versatile heritage, or name+source uuid collided. Create a new ability_block with type "heritage" in this source and pass that id.',
      };
    }

    return upsertResponseWrapper(procedure, result);
  });
});
