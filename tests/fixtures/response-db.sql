-- Synthetic data for the isolated PostgreSQL/PostgREST browser workflow, never a shared project.
insert into auth.users(id) values
  ('00000000-0000-4000-8000-000000000009'),
  ('00000000-0000-4000-8000-000000000010');
insert into public.analysis_targets(id, owner_id, name, platform, source_url) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', '00000000-0000-4000-8000-000000000009', 'Response DB bakery', 'google_maps', 'https://www.google.com/maps/place/ResponseDBBakery'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '00000000-0000-4000-8000-000000000009', 'Response DB cafe', 'google_maps', 'https://www.google.com/maps/place/ResponseDBCafe'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '00000000-0000-4000-8000-000000000010', 'Response DB other owner', 'google_maps', 'https://www.google.com/maps/place/ResponseDBOther');
insert into public.reviews(id, analysis_target_id, review_text, rating, source_review_id) values
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'Excellent real database bread', 5, 'response-db-1'),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'Long real database queue', 2, 'response-db-2'),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc3', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Different analysis review', 4, 'response-db-3'),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc4', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'Other owner private review', 3, 'response-db-4');
