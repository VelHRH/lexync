begin;

select plan(24);

insert into auth.users (id)
values
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'),
  ('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4');

insert into public.theme_access (learner_id)
values ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3');

create temporary table theme_entries on commit drop as
select jsonb_agg(jsonb_build_object(
  'expression', expression,
  'translation', translation,
  'example', example,
  'exampleTranslation', example_translation
) order by ordinal) as entries
from (values
  (1, 'maleta', 'suitcase', 'La maleta está llena.', 'The suitcase is full.'),
  (2, 'vuelo', 'flight', 'El vuelo sale tarde.', 'The flight leaves late.'),
  (3, 'billete', 'ticket', 'Compro un billete.', 'I buy a ticket.'),
  (4, 'frontera', 'border', 'Cruzamos la frontera.', 'We cross the border.'),
  (5, 'equipaje', 'luggage', 'El equipaje pesa mucho.', 'The luggage is heavy.'),
  (6, 'aduana', 'customs', 'Pasamos por la aduana.', 'We go through customs.'),
  (7, 'pasaporte', 'passport', 'Muestro el pasaporte.', 'I show the passport.'),
  (8, 'andén', 'platform', 'Espero en el andén.', 'I wait on the platform.')
) as words(ordinal, expression, translation, example, example_translation);
grant select on theme_entries to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

select public.create_learning_language('es');
select public.capture_learning_language_entry(
  (select id from public.learning_languages where learner_id = auth.uid()),
  'uk', 'casa', 'будинок'
);

create temporary table spanish on commit drop as
select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'es';
grant select on spanish to authenticated;

select is(public.has_theme_access(), true, 'a Learner granted Theme Access has it');
select is(public.theme_answer_language((select id from spanish)), 'uk', 'a Theme answers in the Preferred Answer Language');

select throws_ok(
  format($$select public.create_theme(%L, 'travel', 'Travel', 'sports_team', '{"subtopic":"Airports"}', %L)$$, (select id from spanish), (select entries from theme_entries)),
  'P0001',
  'Theme Source kind is unsupported.',
  'a Theme Source kind outside the closed list is refused'
);

select throws_ok(
  format($$select public.create_theme(%L, 'travel', 'Travel', 'general_topic', '{"subtopic":"Airports"}', %L)$$, (select id from spanish), (select jsonb_path_query_array(entries, '$[0 to 6]') from theme_entries)),
  'P0001',
  'A first Premium Lesson needs between 8 and 12 new Senses.',
  'a first Premium Lesson cannot have fewer than eight new Senses'
);

select throws_ok(
  format($$select public.create_theme(%L, 'travel', 'Travel', 'general_topic', '{"subtopic":"Airports"}', %L)$$, (select id from spanish), (select entries || jsonb_build_array(entries -> 0) from theme_entries)),
  'P0001',
  'A first Premium Lesson needs between 8 and 12 new Senses.',
  'repeated Expressions do not count as distinct new Senses'
);

select is((select count(*) from public.libraries where name = 'Travel'), 0::bigint, 'a refused Theme leaves no Library behind');

create temporary table created on commit drop as
select public.create_theme(
  (select id from spanish),
  '  I want to learn Spanish for travelling  ',
  ' Travel ',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  (select entries from theme_entries)
) as payload;
grant select on created to authenticated;

select is((select count(*) from public.themes), 1::bigint, 'confirming creates one Theme');

select is(
  (select row(themes.name, themes.description, themes.source_kind, themes.source_position, themes.learning_language_id)::text from public.themes),
  row('Travel', 'I want to learn Spanish for travelling', 'general_topic', '{"step": 1, "subtopic": "Airports"}'::jsonb, (select id from spanish))::text,
  'the Theme records its name, description, Theme Source kind and Source Position in the Learning Language'
);

select is(
  (select row(libraries.name, libraries.answer_language_tag, libraries.is_default, libraries.visibility)::text
   from public.libraries join public.themes on themes.library_id = libraries.id),
  row('Travel', 'uk', false, 'private')::text,
  'the Theme owns a private Library named after it that declares the Preferred Answer Language'
);

select is(
  (select count(*) from public.learning_vocabulary_entries join public.themes on themes.library_id = learning_vocabulary_entries.library_id),
  8::bigint,
  'every generated Expression is an ordinary Vocabulary Entry in the Theme Library'
);

select is(
  (select count(*)
   from public.translations
   join public.senses on senses.id = translations.sense_id
   join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
   join public.themes on themes.library_id = vocabulary_entries.library_id
   where translations.answer_language_tag = 'uk'),
  8::bigint,
  'every generated Sense has a Translation in the Preferred Answer Language'
);

select is(
  (select count(*)
   from public.sense_examples
   join public.senses on senses.id = sense_examples.sense_id
   join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
   join public.themes on themes.library_id = vocabulary_entries.library_id),
  8::bigint,
  'every generated Sense has an Example'
);

select is(
  (select row(lessons.source, lessons.status, lessons.library_id = themes.library_id, lessons.collection_id is null)::text
   from public.lessons
   join public.themes on true
   where lessons.id = ((select payload from created) -> 'lesson' ->> 'id')::uuid),
  row('vocabulary', 'active', true, true)::text,
  'the first Premium Lesson is an active Vocabulary Lesson scoped to the Theme Library'
);

select is(
  (select total_count from public.lessons where id = ((select payload from created) -> 'lesson' ->> 'id')::uuid),
  8,
  'the first Premium Lesson asks every new Sense'
);

select is(
  ((select payload from created) -> 'theme' ->> 'libraryId')::uuid,
  (select library_id from public.themes),
  'the response names the Theme Library'
);

select throws_ok(
  format($$select public.create_theme(%L, 'food', 'Food', 'general_topic', '{"subtopic":"Markets"}', %L)$$, (select id from spanish), (select entries from theme_entries)),
  'P0001',
  'Finish the Lesson in progress before starting a Theme.',
  'a Theme cannot start while another Lesson is in progress'
);

select throws_ok(
  $$insert into public.themes (learner_id, learning_language_id, library_id, name, description, source_kind, source_position) values (auth.uid(), (select id from spanish), (select library_id from public.themes), 'X', 'x', 'general_topic', '{}')$$,
  '42501',
  null,
  'a Learner cannot write Themes directly'
);

select throws_ok(
  $$insert into public.theme_access (learner_id) values ('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4')$$,
  '42501',
  null,
  'a Learner cannot grant Theme Access'
);

select set_config('request.jwt.claim.sub', 'd4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', true);
select public.create_learning_language('es');

select is(public.has_theme_access(), false, 'a Learner without Theme Access does not have it');
select is((select count(*) from public.themes), 0::bigint, 'a Learner cannot read another Learner''s Theme');

select throws_ok(
  format(
    $$select public.create_theme(%L, 'travel', 'Travel', 'general_topic', '{"subtopic":"Airports"}', %L)$$,
    (select id from public.learning_languages where learner_id = auth.uid()),
    (select entries from theme_entries)
  ),
  'P0001',
  'Themes are a paid feature. Theme Access is required.',
  'a Learner without Theme Access cannot create a Theme'
);

select is((select count(*) from public.libraries where learner_id = auth.uid()), 0::bigint, 'a refused Theme creates no Library');

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);
select public.discard_lesson(((select payload from created) -> 'lesson' ->> 'id')::uuid);
select public.delete_library((select library_id from public.themes));

select is((select count(*) from public.themes), 0::bigint, 'deleting the Theme Library deletes the Theme');

reset role;
select is(
  (select count(*) from public.theme_access where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'),
  1::bigint,
  'Theme Access is a per-account flag the owner sets directly'
);

select * from finish();
rollback;
