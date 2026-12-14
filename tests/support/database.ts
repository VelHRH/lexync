import { spawnSync } from 'node:child_process';

export function recordActiveDays(learnerId: string, localDates: string[]) {
  const databaseUrl = process.env.LEXYNC_SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error('LEXYNC_SUPABASE_DB_URL is required.');
  const result = spawnSync('psql', [
    databaseUrl,
    '--no-psqlrc',
    '--quiet',
    '--set', 'ON_ERROR_STOP=1',
    '--set', `learner_id=${learnerId}`,
    '--set', `local_dates={${localDates.join(',')}}`,
  ], {
    encoding: 'utf8',
    input: `insert into public.active_days (learner_id, local_date, timezone)
select :'learner_id'::uuid, local_date, 'UTC'
from unnest(:'local_dates'::date[]) as local_date
on conflict (learner_id, local_date) do nothing;
`,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || 'The Active Days could not be recorded.');
}

export function requireUsernameChoice(learnerId: string) {
  const databaseUrl = process.env.LEXYNC_SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error('LEXYNC_SUPABASE_DB_URL is required.');
  const result = spawnSync('psql', [
    databaseUrl,
    '--no-psqlrc',
    '--quiet',
    '--set', 'ON_ERROR_STOP=1',
    '--set', `learner_id=${learnerId}`,
  ], {
    encoding: 'utf8',
    input: `update public.learner_profiles set username_confirmed = false where learner_id = :'learner_id'::uuid;
`,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || 'The username could not be reset.');
}

export function linkExampleToSense(exampleId: string, senseId: string) {
  const databaseUrl = process.env.LEXYNC_SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error('LEXYNC_SUPABASE_DB_URL is required.');
  const result = spawnSync('psql', [
    databaseUrl,
    '--no-psqlrc',
    '--quiet',
    '--set', 'ON_ERROR_STOP=1',
    '--set', `example_id=${exampleId}`,
    '--set', `sense_id=${senseId}`,
  ], {
    encoding: 'utf8',
    input: `insert into public.sense_examples (learner_id, sense_id, example_id)
select senses.learner_id, senses.id, :'example_id'::uuid
from public.senses
where senses.id = :'sense_id'::uuid;
`,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || 'The Example could not be linked to the Sense.');
}

export function grantThemeAccess(learnerId: string) {
  const databaseUrl = process.env.LEXYNC_SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error('LEXYNC_SUPABASE_DB_URL is required.');
  const result = spawnSync('psql', [
    databaseUrl,
    '--no-psqlrc',
    '--quiet',
    '--set', 'ON_ERROR_STOP=1',
    '--set', `learner_id=${learnerId}`,
  ], {
    encoding: 'utf8',
    input: `insert into public.theme_access (learner_id) values (:'learner_id'::uuid) on conflict do nothing;
`,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || 'Theme Access could not be granted.');
}
