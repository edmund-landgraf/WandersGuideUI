// Creates the protected owner for published-module campaigns and characters.
// Reads the local stack service role from the wanderers-guide .env and prints only status and user id.
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const email = 'published_campaigns@wandersguide.site';
const envText = readFileSync(new URL('../../wanderers-guide/.env', import.meta.url), 'utf8');
const envValue = (name) => {
  const line = envText.split(/\r?\n/).find((row) => row.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim().replace(/^"|"$/g, '') : '';
};
const url = 'http://127.0.0.1:8000';
const key = envValue('SERVICE_ROLE_KEY') || envValue('SUPABASE_SERVICE_ROLE_KEY');
if (!key) {
  console.error('NO_SERVICE_ROLE');
  process.exit(1);
}
const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

let userId = '';
for (let page = 1; page <= 20; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) {
    console.error('LIST_FAILED');
    process.exit(1);
  }
  const found = (data?.users ?? []).find((user) => (user.email ?? '').toLowerCase() === email);
  if (found) {
    userId = found.id;
    break;
  }
  if (!data?.users || data.users.length < 1000) break;
}

if (!userId) {
  const password = crypto.randomUUID() + crypto.randomUUID();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: 'Published campaigns' },
  });
  if (error || !data.user) {
    console.error(`CREATE_FAILED ${error?.message ?? ''}`.trim());
    process.exit(1);
  }
  userId = data.user.id;
  console.log('created');
} else {
  console.log('exists');
  const password = process.env.PUBLISHED_CAMPAIGNS_PASSWORD;
  if (password) {
    const { error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) {
      console.error(`PASSWORD_FAILED ${error.message}`);
      process.exit(1);
    }
    console.log('password-set');
  }
}

const { data: profile, error: profileError } = await admin.from('public_user').select('user_id').eq('user_id', userId).maybeSingle();
if (profileError) {
  console.error('PROFILE_READ_FAILED');
  process.exit(1);
}
if (!profile) {
  const { error } = await admin.from('public_user').insert({ user_id: userId, display_name: 'Published campaigns' });
  if (error && error.code !== '23505') {
    console.error('PROFILE_CREATE_FAILED');
    process.exit(1);
  }
  console.log('profile-created');
} else {
  await admin.from('public_user').update({ display_name: 'Published campaigns' }).eq('user_id', userId);
  console.log('profile-ready');
}
console.log(userId);
