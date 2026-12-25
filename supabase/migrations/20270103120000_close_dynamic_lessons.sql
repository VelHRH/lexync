create or replace function public.create_dynamic_lesson(
  p_learning_language_id uuid,
  p_questions jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  raise exception 'Dynamic Lessons are no longer created.';
end;
$$;
