do $$
declare
  routine regprocedure;
begin
  foreach routine in array array[
    'public.create_theme(uuid, text, text, text, jsonb, jsonb, jsonb)'::regprocedure,
    'public.start_vocabulary_lesson(uuid, uuid, uuid, boolean)'::regprocedure,
    'public.continue_theme(uuid, jsonb, jsonb, jsonb)'::regprocedure
  ]
  loop
    execute replace(pg_get_functiondef(routine), 'Premium Lesson', 'Theme Lesson');
  end loop;
end;
$$;
