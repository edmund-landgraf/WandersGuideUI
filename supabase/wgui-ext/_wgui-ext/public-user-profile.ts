/** Stock create-campaign when Auth has a session but no public_user row. */
export const MISSING_PUBLIC_USER_CREATE_CAMPAIGN_MESSAGE = 'Sign in again to create a campaign.';

export function displayNameFromAuthUser(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): string {
  const meta = user.user_metadata ?? {};
  const named = [meta.display_name, meta.name, meta.full_name].find(
    (value) => typeof value === 'string' && value.trim() !== ''
  ) as string | undefined;
  if (named) return named.trim();
  const email = user.email?.split('@')[0];
  return email && email.trim() ? email.trim() : 'Unknown User';
}

/** True when a missing profile, not a missing edge function, caused the error. */
export function isMissingPublicUserMessage(message: string): boolean {
  return /user not found/i.test(message) || /sign in again to create a campaign/i.test(message);
}
