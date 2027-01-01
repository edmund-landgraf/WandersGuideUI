import { describe, expect, it } from 'vitest';
import {
  displayNameFromAuthUser,
  isMissingPublicUserMessage,
  MISSING_PUBLIC_USER_CREATE_CAMPAIGN_MESSAGE,
} from '../../../supabase/wgui-ext/_wgui-ext/public-user-profile';
import {
  creatureRequiredColumns,
  encounterRequiredColumns,
  DEFAULT_ENCOUNTER_COLOR,
  DEFAULT_ENCOUNTER_ICON,
} from '../../../supabase/wgui-ext/_wgui-ext/seed-defaults';

describe('wgui-ext seed defaults', () => {
  it('supplies the same icon and color the campaign UI uses for new encounters', () => {
    expect(encounterRequiredColumns()).toEqual({
      icon: DEFAULT_ENCOUNTER_ICON,
      color: DEFAULT_ENCOUNTER_COLOR,
    });
    expect(encounterRequiredColumns({ icon: 'sword', color: '#ff0000' })).toEqual({
      icon: 'sword',
      color: '#ff0000',
    });
  });

  it('generates a uuid for creature inserts the catalog create path does not fill', () => {
    const first = creatureRequiredColumns();
    const second = creatureRequiredColumns();
    expect(first.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(second.uuid).not.toBe(first.uuid);
    expect(creatureRequiredColumns({ uuid: 'fixed-uuid' }).uuid).toBe('fixed-uuid');
  });
});

describe('missing public_user campaign message', () => {
  it('matches stock create-campaign, not the older User not found string', () => {
    expect(MISSING_PUBLIC_USER_CREATE_CAMPAIGN_MESSAGE).toBe('Sign in again to create a campaign.');
    expect(isMissingPublicUserMessage(MISSING_PUBLIC_USER_CREATE_CAMPAIGN_MESSAGE)).toBe(true);
    expect(isMissingPublicUserMessage('User not found')).toBe(true);
    expect(isMissingPublicUserMessage('function not found')).toBe(false);
  });

  it('picks a display name the Auth trigger would have stored', () => {
    expect(displayNameFromAuthUser({ user_metadata: { display_name: ' Ada ' } })).toBe('Ada');
    expect(displayNameFromAuthUser({ email: 'gm@example.test' })).toBe('gm');
    expect(displayNameFromAuthUser({})).toBe('Unknown User');
  });
});
