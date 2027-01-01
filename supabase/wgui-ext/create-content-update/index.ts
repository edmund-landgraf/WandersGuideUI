// Overlay of wanderers-guide create-content-update.
// Stock handler inserts the PENDING row, then POSTs to content-updates-bot.onrender.com
// and returns "Failed to insert data" when that bot has no message_id — even though
// the row is already committed. This overlay keeps the insert, names validation/Postgres
// errors, and still returns the row if Discord is unreachable.
// @ts-ignore
import { serve } from 'std/server';
import {
  connect,
  createServiceClient,
  fetchData,
  getPublicUser,
  updateData,
  upsertResponseWrapper,
} from '../_shared/helpers.ts';
import type { ContentSource, ContentUpdate, PublicUser } from '../_shared/content';

const TYPES = [
  'trait',
  'item',
  'spell',
  'class',
  'archetype',
  'versatile-heritage',
  'class-archetype',
  'ability-block',
  'creature',
  'ancestry',
  'background',
  'language',
  'content-source',
] as const;

const ACTIONS = ['UPDATE', 'CREATE', 'DELETE'] as const;

function namedError(field: string, message: string) {
  return { status: 'fail' as const, data: { code: 'VALIDATION_ERROR', field, message } };
}

function postgresField(error: { code?: string; message?: string; details?: string; hint?: string }) {
  const text = `${error.message ?? ''} ${error.details ?? ''} ${error.hint ?? ''}`;
  const column = /\bcolumn "([^"]+)"/.exec(text)?.[1]
    ?? /null value in column "([^"]+)"/.exec(text)?.[1]
    ?? /invalid input value for enum \w+: "([^"]+)"/.exec(text)?.[1];
  if (column && TYPES.includes(column as (typeof TYPES)[number]) === false) {
    if (['type', 'action', 'data', 'content_source_id', 'ref_id', 'user_id'].includes(column)) {
      return column;
    }
  }
  if (/enum/i.test(text) && /type/i.test(text)) return 'type';
  if (/enum/i.test(text) && /action/i.test(text)) return 'action';
  return column ?? undefined;
}

serve(async (req: Request) => {
  return await connect(req, async (client, body, token) => {
    const { type, ref_id, action, data, content_source_id } = body as ContentUpdate;

    if (typeof type !== 'string' || !(TYPES as readonly string[]).includes(type)) {
      return namedError('type', `type must be one of: ${TYPES.join(', ')}. Received ${JSON.stringify(type)}.`);
    }
    if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) {
      return namedError('action', `action must be one of: ${ACTIONS.join(', ')}. Received ${JSON.stringify(action)}.`);
    }
    if (typeof content_source_id !== 'number' || !Number.isInteger(content_source_id)) {
      return namedError('content_source_id', 'content_source_id must be an integer.');
    }
    if (data == null || typeof data !== 'object' || Array.isArray(data)) {
      return namedError('data', 'data must be an object (the proposed content row).');
    }
    const row = data as Record<string, unknown>;
    if (action === 'CREATE' && (typeof row.name !== 'string' || !row.name.trim())) {
      return namedError('data.name', 'action CREATE requires data.name (non-empty string).');
    }
    if (action === 'UPDATE' || action === 'DELETE') {
      const id = row.id ?? ref_id;
      if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
        return namedError('ref_id', `action ${action} requires a positive integer ref_id or data.id.`);
      }
    }

    const user = await getPublicUser(client, token, { rejectAnonymous: true });
    if (!user || user.deactivated) {
      return { status: 'fail', data: { message: 'Account is unavailable' } };
    }

    const service = createServiceClient();
    const { data: result, error } = await service.from('content_update').insert({
      user_id: user.user_id,
      type,
      ref_id: ref_id ?? null,
      action,
      data,
      content_source_id,
      status: {
        state: 'PENDING',
        discord_user_id: undefined,
        discord_user_name: undefined,
      },
      upvotes: [],
      downvotes: [],
    }).select().single();
    if (error) {
      const field = postgresField(error);
      return {
        status: 'fail' as const,
        data: {
          code: 'VALIDATION_ERROR',
          field: field ?? 'data',
          message: field
            ? `${field}: ${error.message}`
            : error.message ?? 'Failed to insert content_update',
          postgres: { code: error.code, details: error.details, hint: error.hint },
        },
      };
    }

    if (!result) {
      return { status: 'error', message: 'content_update insert returned no row' };
    }

    try {
      const sources = await fetchData<ContentSource>(client, 'content_source', [
        { column: 'id', value: result.content_source_id },
      ]);
      const sourceName = sources.find((s) => s.id === result.content_source_id)?.name ?? 'Unknown';
      const users = await fetchData<PublicUser>(createServiceClient(), 'public_user', [
        { column: 'user_id', value: result.user_id },
      ]);
      const userName = users.length > 0 ? users[0].display_name : 'Unknown';

      const res = await fetch('https://content-updates-bot.onrender.com/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // @ts-ignore
          Authorization: `Bearer ${Deno.env.get('CONTENT_UPDATE_KEY')}`,
        },
        body: JSON.stringify({
          update: result,
          username: userName,
          source: sourceName,
        }),
      });
      const response = await res.json();
      const messageId = response?.message_id;
      if (messageId) {
        const { status: updateStatus } = await updateData(service, 'content_update', result.id, {
          discord_msg_id: messageId,
        });
        if (updateStatus === 'SUCCESS') {
          return upsertResponseWrapper('insert', { ...result, discord_msg_id: messageId });
        }
      }
    } catch (_discord) {
      // Discord is best-effort. The proposal row is already committed.
    }

    return upsertResponseWrapper('insert', result);
  });
});
