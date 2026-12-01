begin;

select plan(23);

insert into auth.users (id)
values
  ('56565656-5656-5656-5656-565656565656'),
  ('78787878-7878-7878-7878-787878787878');

set local role authenticated;
select set_config('request.jwt.claim.sub', '56565656-5656-5656-5656-565656565656', true);

select public.create_study_pair('es', 'en');

select public.capture_manual_entry(
  (select id from public.study_pairs where learner_id = auth.uid()),
  format('palabra%s', lpad(number::text, 2, '0')),
  format('word %s', number),
  null
)
from generate_series(1, 55) as number;

reset role;
update public.learning_vocabulary_entries
set created_at = now() - make_interval(mins => 100 - substring(expression from 8)::integer)
where learner_id = '56565656-5656-5656-5656-565656565656';
set local role authenticated;
select set_config('test.language_id', (select id::text from public.learning_languages where learner_id = auth.uid()), true);

create temporary table first_page on commit drop as
select public.library_page(current_setting('test.language_id')::uuid) as page;

select is(
  (select jsonb_array_length(page->'entries') from first_page),
  50,
  'the first page holds 50 Vocabulary Entries'
);
select is(
  (select page->'entries'->0->>'expression' from first_page),
  'palabra55',
  'the newest Vocabulary Entry opens the first page'
);
select is(
  (select page->'entries'->49->>'expression' from first_page),
  'palabra06',
  'the first page ends at the 50th newest Vocabulary Entry'
);
select is(
  (select page->'entries'->0->'senses'->0->'translations'->0->>'text' from first_page),
  'word 55',
  'page entries carry their Senses and Translations'
);
select ok(
  (select page->>'next_cursor' is not null from first_page),
  'a cursor points past the first page'
);
select is(
  (select (page->>'total_count')::integer from first_page),
  55,
  'the total counts every Vocabulary Entry of the Learning Language'
);

create temporary table second_page on commit drop as
select public.library_page(
  current_setting('test.language_id')::uuid,
  p_cursor => (select page->>'next_cursor' from first_page)
) as page;

select is(
  (select array_agg(entry.value->>'expression' order by entry.position) from second_page, jsonb_array_elements(page->'entries') with ordinality as entry(value, position)),
  array['palabra05', 'palabra04', 'palabra03', 'palabra02', 'palabra01'],
  'the cursor continues with the remaining older Vocabulary Entries'
);
select ok(
  (select page->>'next_cursor' is null from second_page),
  'no cursor is returned once nothing remains'
);

select set_config(
  'test.collection_id',
  (public.create_collection(current_setting('test.language_id')::uuid, 'Travel')->>'id'),
  true
);
select public.add_collection_membership(current_setting('test.collection_id')::uuid, id)
from public.learning_vocabulary_entries
where learner_id = auth.uid()
  and expression in ('palabra01', 'palabra02');

create function pg_temp.page_expressions(page jsonb)
returns text[]
language sql
as $$
  select coalesce(array_agg(entry.value->>'expression' order by entry.position), '{}')
  from jsonb_array_elements(page->'entries') with ordinality as entry(value, position)
$$;

select is(
  pg_temp.page_expressions(public.library_page(current_setting('test.language_id')::uuid, p_query => '  PALABRA02 ')),
  array['palabra02'],
  'search matches an Expression beyond the first page, ignoring case and surrounding space'
);
select is(
  pg_temp.page_expressions(public.library_page(current_setting('test.language_id')::uuid, p_query => 'word   3', p_limit => 5)),
  array['palabra39', 'palabra38', 'palabra37', 'palabra36', 'palabra35'],
  'search matches Translations and pages newest first'
);
select is(
  (public.library_page(current_setting('test.language_id')::uuid, p_query => 'word 3', p_limit => 5)->>'matching_count')::integer,
  11,
  'the matching count covers every searched match, not only the page'
);
select ok(
  public.library_page(current_setting('test.language_id')::uuid, p_query => 'word 3', p_limit => 5)->>'next_cursor' is not null,
  'searched results paginate with a cursor'
);
select is(
  pg_temp.page_expressions(public.library_page(
    current_setting('test.language_id')::uuid,
    p_query => 'word 3',
    p_limit => 5,
    p_cursor => public.library_page(current_setting('test.language_id')::uuid, p_query => 'word 3', p_limit => 10)->>'next_cursor'
  )),
  array['palabra03'],
  'the search cursor continues with the remaining matches'
);
select is(
  pg_temp.page_expressions(public.library_page(current_setting('test.language_id')::uuid, p_collection_id => current_setting('test.collection_id')::uuid)),
  array['palabra02', 'palabra01'],
  'the Collection filter returns members beyond the first page'
);
select is(
  public.library_page(current_setting('test.language_id')::uuid, p_collection_id => current_setting('test.collection_id')::uuid)->'entries'->0->'collection_ids',
  jsonb_build_array(current_setting('test.collection_id')),
  'page entries list their Collections'
);
select is(
  (public.library_page(current_setting('test.language_id')::uuid, p_unfiled => true)->>'matching_count')::integer,
  53,
  'the unfiled filter counts Vocabulary Entries outside every Collection'
);
select ok(
  not (pg_temp.page_expressions(public.library_page(current_setting('test.language_id')::uuid, p_unfiled => true, p_limit => 500)) && array['palabra01', 'palabra02']),
  'the unfiled filter leaves out filed Vocabulary Entries'
);
select is(
  (public.library_page(current_setting('test.language_id')::uuid)->>'unfiled_count')::integer,
  53,
  'every page reports how many Vocabulary Entries are outside a Collection'
);
select is(
  (public.library_page(current_setting('test.language_id')::uuid, p_progress_state => 'new')->'entries'->0->>'progress_state'),
  'new',
  'page entries carry their Vocabulary Progress State'
);
select is(
  (public.library_page(current_setting('test.language_id')::uuid, p_progress_state => 'learned')->>'matching_count')::integer,
  0,
  'the progress filter matches only Vocabulary Entries in that state'
);

select is(
  (public.collection_entry_candidates(current_setting('test.collection_id')::uuid)->0),
  jsonb_build_object(
    'learning_vocabulary_entry_id', (select id from public.learning_vocabulary_entries where learner_id = auth.uid() and expression = 'palabra55'),
    'expression', 'palabra55',
    'translations', jsonb_build_array('word 55')
  ),
  'Collection candidates list the newest Vocabulary Entry first with its Translations'
);
select is(
  (select count(*)::integer from jsonb_array_elements(public.collection_entry_candidates(current_setting('test.collection_id')::uuid)) as candidate where candidate->>'expression' in ('palabra01', 'palabra02')),
  0,
  'Collection candidates leave out the Collection''s members'
);

select set_config('request.jwt.claim.sub', '78787878-7878-7878-7878-787878787878', true);
select throws_ok(
  format($$select public.library_page(%L)$$, current_setting('test.language_id')),
  'P0001',
  'Learning Language is unavailable.',
  'another Learner cannot page through the Library'
);

select * from finish();
rollback;
