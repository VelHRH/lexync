begin;

select plan(13);

select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);
select set_config('app.lesson_example_pause', '0', true);

insert into auth.users (id) values
  ('36000000-0000-0000-0000-000000000001'),
  ('36000000-0000-0000-0000-000000000002');

insert into public.theme_access (learner_id) values
  ('36000000-0000-0000-0000-000000000001'),
  ('36000000-0000-0000-0000-000000000002');

create temporary table state (key text primary key, value jsonb) on commit drop;
grant all on state to authenticated;

insert into state (key, value)
select 'entries', jsonb_agg(jsonb_build_object(
  'expression', word,
  'translation', word || ' meaning',
  'example', 'El agua y ' || word || '.',
  'exampleTranslation', 'Water and ' || word || '.'
) order by ordinal)
from unnest(array['ciclo', 'calienta', 'lluvia', 'ríos', 'plantas', 'suelo', 'nube', 'valle']) with ordinality as words(word, ordinal);

set local role authenticated;
select set_config('request.jwt.claim.sub', '36000000-0000-0000-0000-000000000002', true);
select public.create_learning_language('es');
select set_config('request.jwt.claim.sub', '36000000-0000-0000-0000-000000000001', true);
select public.create_learning_language('es');
reset role;

insert into state (key, value)
select 'language', to_jsonb(id) from public.learning_languages where learner_id = '36000000-0000-0000-0000-000000000001';
insert into state (key, value)
select 'other language', to_jsonb(id) from public.learning_languages where learner_id = '36000000-0000-0000-0000-000000000002';

insert into public.learning_materials (id, learner_id, learning_language_id, file_name, storage_path, byte_size, status, normalized_text)
select material.id, material.learner_id, material.language_id, material.file_name,
  material.learner_id || '/' || material.language_id || '/' || material.id || '/' || material.file_name, 10, material.status,
  case when material.status = 'ready' then 'Agua' end
from (values
  ('36000000-0000-0000-0000-000000000021'::uuid, '36000000-0000-0000-0000-000000000001'::uuid, (select (value #>> '{}')::uuid from state where key = 'language'), 'agua.txt', 'ready'),
  ('36000000-0000-0000-0000-000000000022'::uuid, '36000000-0000-0000-0000-000000000001'::uuid, (select (value #>> '{}')::uuid from state where key = 'language'), 'borrador.txt', 'processing'),
  ('36000000-0000-0000-0000-000000000023'::uuid, '36000000-0000-0000-0000-000000000002'::uuid, (select (value #>> '{}')::uuid from state where key = 'other language'), 'ajeno.txt', 'ready')
) as material(id, learner_id, language_id, file_name, status);

insert into public.learning_material_passages (id, material_id, learner_id, learning_language_id, ordinal, source_start, source_end, passage_text, embedding_model, embedding_dimension, passage_schema_version, embedding)
select passage.id, passage.material_id, materials.learner_id, materials.learning_language_id, passage.ordinal, passage.ordinal * 100, passage.ordinal * 100 + 99, passage.passage_text,
  'ci-deterministic', 768, 1, ('[' || '1,' || repeat('0,', 766) || '0]')::extensions.vector(768)
from (values
  ('36000000-0000-0000-0000-000000000031'::uuid, '36000000-0000-0000-0000-000000000021'::uuid, 0, 'El ciclo del agua empieza en el mar. El sol calienta el agua.'),
  ('36000000-0000-0000-0000-000000000032'::uuid, '36000000-0000-0000-0000-000000000021'::uuid, 1, 'Los ríos llevan el agua al valle. Las plantas beben del suelo.'),
  ('36000000-0000-0000-0000-000000000033'::uuid, '36000000-0000-0000-0000-000000000022'::uuid, 0, 'Un borrador sin terminar.'),
  ('36000000-0000-0000-0000-000000000034'::uuid, '36000000-0000-0000-0000-000000000023'::uuid, 0, 'El agua de otra persona.')
) as passage(id, material_id, ordinal, passage_text)
join public.learning_materials as materials on materials.id = passage.material_id;

insert into state (key, value) values
  ('source', '{"passages":[{"id":"36000000-0000-0000-0000-000000000031"},{"id":"36000000-0000-0000-0000-000000000032"}]}'),
  ('position', '{"step":1,"passageIndex":1,"passageId":"36000000-0000-0000-0000-000000000032","sentence":1,"next":{"passageIndex":1,"passageId":"36000000-0000-0000-0000-000000000032","sentence":2}}');

set local role authenticated;
select set_config('request.jwt.claim.sub', '36000000-0000-0000-0000-000000000001', true);

select throws_ok(
  format($$select public.create_theme(%L, 'el ciclo del agua', 'El ciclo del agua', 'learning_material', %L, %L)$$,
    (select value #>> '{}' from state where key = 'language'),
    (select value from state where key = 'position'),
    (select value from state where key = 'entries')),
  'P0001',
  'A Learning Material Theme needs the passages that cover it.',
  'a Learning Material Theme cannot start without its covering passages'
);

select throws_ok(
  format($$select public.create_theme(%L, 'el ciclo del agua', 'El ciclo del agua', 'learning_material', %L, %L, '{"passages":[{"id":"36000000-0000-0000-0000-000000000034"}]}')$$,
    (select value #>> '{}' from state where key = 'language'),
    (select value from state where key = 'position'),
    (select value from state where key = 'entries')),
  'P0001',
  'A Learning Material Theme needs the passages that cover it.',
  'a Learning Material Theme cannot walk another Learner''s passages'
);

select throws_ok(
  format($$select public.create_theme(%L, 'el ciclo del agua', 'El ciclo del agua', 'learning_material', %L, %L, '{"passages":[{"id":"36000000-0000-0000-0000-000000000033"}]}')$$,
    (select value #>> '{}' from state where key = 'language'),
    (select value from state where key = 'position'),
    (select value from state where key = 'entries')),
  'P0001',
  'A Learning Material Theme needs the passages that cover it.',
  'a Learning Material Theme walks only ready Learning Materials'
);

select throws_ok(
  format($$select public.create_theme(%L, 'el ciclo del agua', 'El ciclo del agua', 'learning_material', %L, %L, %L)$$,
    (select value #>> '{}' from state where key = 'language'),
    '{"step":1,"passageIndex":0,"passageId":"36000000-0000-0000-0000-000000000032","sentence":1,"next":null}',
    (select value from state where key = 'entries'),
    (select value from state where key = 'source')),
  'P0001',
  'The Source Position is not in the Learning Material Theme Source.',
  'a Source Position must name the passage at its index'
);

insert into state (key, value)
select 'created', public.create_theme(
  (select value #>> '{}' from state where key = 'language')::uuid,
  'el ciclo del agua',
  'El ciclo del agua',
  'learning_material',
  (select value from state where key = 'position'),
  (select value from state where key = 'entries'),
  (select value from state where key = 'source')
);

insert into state (key, value)
select 'theme', to_jsonb(id) from public.themes;

select is(
  (select row(source_kind, jsonb_array_length(source -> 'passages'), source_position ->> 'passageId', source_position ->> 'sentence')::text from public.themes),
  row('learning_material', 2, '36000000-0000-0000-0000-000000000032', '1')::text,
  'a Learning Material Theme records its covering passages and the passage and sentence reached'
);

select is(
  public.learning_material_theme_passages((select (value #>> '{}')::uuid from state where key = 'theme')),
  '[{"id":"36000000-0000-0000-0000-000000000031","text":"El ciclo del agua empieza en el mar. El sol calienta el agua."},{"id":"36000000-0000-0000-0000-000000000032","text":"Los ríos llevan el agua al valle. Las plantas beben del suelo."}]'::jsonb,
  'the Theme reads its covering passages in source order'
);

select public.discard_lesson((select (value -> 'lesson' ->> 'id')::uuid from state where key = 'created'));

select throws_ok(
  format($$select public.continue_theme(%L, %L, '[{"expression":"bebe","translation":"drinks","example":"Las plantas beben del suelo."}]')$$,
    (select value #>> '{}' from state where key = 'theme'),
    (select value from state where key = 'position')),
  'P0001',
  'A Learning Material Theme never walks a sentence again.',
  'a continuation cannot stay on the sentence already reached'
);

select throws_ok(
  format($$select public.continue_theme(%L, %L, '[{"expression":"bebe","translation":"drinks","example":"El sol calienta el agua."}]')$$,
    (select value #>> '{}' from state where key = 'theme'),
    '{"step":2,"passageIndex":0,"passageId":"36000000-0000-0000-0000-000000000031","sentence":2,"next":{"passageIndex":1,"passageId":"36000000-0000-0000-0000-000000000032","sentence":1}}'),
  'P0001',
  'A Learning Material Theme never walks a sentence again.',
  'a continuation cannot move back to an earlier passage'
);

insert into state (key, value)
select 'continued', public.continue_theme(
  (select (value #>> '{}')::uuid from state where key = 'theme'),
  '{"step":2,"passageIndex":1,"passageId":"36000000-0000-0000-0000-000000000032","sentence":2,"next":null}',
  '[{"expression":"beben","translation":"drink","example":"Las plantas beben del suelo.","exampleTranslation":"Plants drink from the soil."}]'
);

select is(
  (select row(source_position ->> 'sentence', source_position -> 'next')::text from public.themes),
  row('2', 'null')::text,
  'a continuation advances to the next sentence'
);

select public.discard_lesson((select (value -> 'lesson' ->> 'id')::uuid from state where key = 'continued'));

insert into state (key, value)
select 'general', public.continue_theme(
  (select (value #>> '{}')::uuid from state where key = 'theme'),
  '{"step":3,"subtopic":"El agua en la ciudad"}',
  '[{"expression":"grifo","translation":"tap","example":"El grifo da agua.","exampleTranslation":"The tap gives water."}]'
);

select is(
  (select row(source_kind, source_position ->> 'subtopic')::text from public.themes),
  row('learning_material', 'El agua en la ciudad')::text,
  'once the covering passages run out the Theme continues as a general topic'
);

select public.discard_lesson((select (value -> 'lesson' ->> 'id')::uuid from state where key = 'general'));

select throws_ok(
  format($$select public.continue_theme(%L, %L, '[{"expression":"mar","translation":"sea","example":"El ciclo del agua empieza en el mar."}]')$$,
    (select value #>> '{}' from state where key = 'theme'),
    '{"step":4,"passageIndex":0,"passageId":"36000000-0000-0000-0000-000000000031","sentence":1,"next":null}'),
  'P0001',
  'A Learning Material Theme never walks a sentence again.',
  'a Theme that ran out of passages never walks them again'
);

select lives_ok(
  format($$select public.continue_theme(%L, '{"step":4,"subtopic":"El agua en el campo"}', '[{"expression":"pozo","translation":"well","example":"El pozo tiene agua."}]')$$,
    (select value #>> '{}' from state where key = 'theme')),
  'the general topic keeps moving through subtopics'
);

select set_config('request.jwt.claim.sub', '36000000-0000-0000-0000-000000000002', true);

select throws_ok(
  format($$select public.learning_material_theme_passages(%L)$$, (select value #>> '{}' from state where key = 'theme')),
  'P0001',
  'Theme is unavailable.',
  'another Learner cannot read a Theme''s covering passages'
);

select * from finish();
rollback;
