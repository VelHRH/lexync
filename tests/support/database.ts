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

function runLearnerSql(learnerId: string, sql: string, failure: string) {
  const databaseUrl = process.env.LEXYNC_SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error('LEXYNC_SUPABASE_DB_URL is required.');
  const result = spawnSync('psql', [
    databaseUrl,
    '--no-psqlrc',
    '--quiet',
    '--set', 'ON_ERROR_STOP=1',
    '--set', `learner_id=${learnerId}`,
  ], { encoding: 'utf8', input: sql });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || failure);
}

export function revokeThemeAccess(learnerId: string) {
  runLearnerSql(learnerId, `delete from public.theme_access where learner_id = :'learner_id'::uuid;
`, 'Theme Access could not be revoked.');
}

export function useTodaysThemeGenerations(learnerId: string) {
  runLearnerSql(learnerId, `insert into public.theme_generations (learner_id)
select :'learner_id'::uuid from generate_series(1, public.theme_daily_generation_limit());
`, 'Theme generations could not be recorded.');
}

export function stallThemePreparation(learnerId: string) {
  runLearnerSql(learnerId, `update public.theme_prepared_top_ups set started_at = now() - interval '1 hour' where learner_id = :'learner_id'::uuid;
`, 'The preparation could not be stalled.');
}

export function seedReadyMaterial(learnerId: string, learningLanguageId: string, text: string): string {
  const materialId = crypto.randomUUID();
  const passageId = crypto.randomUUID();
  const passage = text.replaceAll("'", "''");
  runLearnerSql(learnerId, `insert into public.learning_materials (id, learner_id, learning_language_id, file_name, storage_path, byte_size, status, normalized_text)
values ('${materialId}', :'learner_id'::uuid, '${learningLanguageId}', 'seed.txt', :'learner_id' || '/${learningLanguageId}/${materialId}/seed.txt', 10, 'ready', '${passage}');
insert into public.learning_material_passages (id, material_id, learner_id, learning_language_id, ordinal, source_start, source_end, passage_text, embedding_model, embedding_dimension, passage_schema_version, embedding)
values ('${passageId}', '${materialId}', :'learner_id'::uuid, '${learningLanguageId}', 0, 0, ${text.length}, '${passage}', 'ci-deterministic', 768, 1, ('[' || '1,' || repeat('0,', 766) || '0]')::extensions.vector(768));
`, 'The Learning Material could not be seeded.');
  return passageId;
}

export function useExampleRecordings(learnerId: string, count: number) {
  runLearnerSql(learnerId, `insert into public.example_recordings (learner_id, example_id, period_started_at)
select :'learner_id'::uuid, gen_random_uuid(), period.started_at
from public.example_recording_period(:'learner_id'::uuid) as period, generate_series(1, ${Math.trunc(count)});
`, 'Example recordings could not be recorded.');
}

export function predateAccessoryReveals(learnerId: string) {
  runLearnerSql(learnerId, `update public.companions set reveals_since = now() where learner_id = :'learner_id'::uuid;
`, 'The Accessory reveals could not be predated.');
}

export type LegacyDynamicQuestion = { prompt: string; choices: string[]; correctAnswer: string; selectedAnswer?: string };

export function seedDynamicLesson(learnerId: string, learningLanguageId: string, questions: LegacyDynamicQuestion[], status: 'active' | 'completed'): string {
  const databaseUrl = process.env.LEXYNC_SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error('LEXYNC_SUPABASE_DB_URL is required.');
  const lessonId = crypto.randomUUID();
  const answered = status === 'completed';
  const correctCount = answered ? questions.filter((question) => (question.selectedAnswer ?? question.correctAnswer) === question.correctAnswer).length : 0;
  const result = spawnSync('psql', [
    databaseUrl,
    '--no-psqlrc',
    '--quiet',
    '--set', 'ON_ERROR_STOP=1',
    '--set', `lesson_id=${lessonId}`,
    '--set', `learner_id=${learnerId}`,
    '--set', `learning_language_id=${learningLanguageId}`,
    '--set', `status=${status}`,
    '--set', `correct_count=${correctCount}`,
    '--set', `questions=${JSON.stringify(questions)}`,
  ], {
    encoding: 'utf8',
    input: `insert into public.lessons (id, learner_id, learning_language_id, source, status, total_count, correct_count, completed_at)
values (:'lesson_id'::uuid, :'learner_id'::uuid, :'learning_language_id'::uuid, 'dynamic', :'status', jsonb_array_length(:'questions'::jsonb), :'correct_count'::integer, case when :'status' = 'completed' then now() end);
insert into public.lesson_questions (lesson_id, learner_id, ordinal, prompt, question_type, direction, answer_language_tag, choices, correct_answer, selected_answer, is_correct, answered_at, continued_at)
select :'lesson_id'::uuid, :'learner_id'::uuid, entries.ordinality, entries.value->>'prompt', 'translation', 'recognition', 'en',
  array(select jsonb_array_elements_text(entries.value->'choices')), entries.value->>'correctAnswer',
  case when :'status' = 'completed' then coalesce(entries.value->>'selectedAnswer', entries.value->>'correctAnswer') end,
  case when :'status' = 'completed' then coalesce(entries.value->>'selectedAnswer', entries.value->>'correctAnswer') = entries.value->>'correctAnswer' end,
  case when :'status' = 'completed' then now() end,
  case when :'status' = 'completed' then now() end
from jsonb_array_elements(:'questions'::jsonb) with ordinality as entries(value, ordinality);
`,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || 'The Dynamic Lesson could not be seeded.');
  return lessonId;
}
