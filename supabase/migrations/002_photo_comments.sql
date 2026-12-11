-- Optional uploader comments shown with photos.
alter table public.photos add column if not exists comment text;
