-- Keep every CMS object private. The backend checks publication or staff access.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('burnrate-cms', 'burnrate-cms', false, 6000000,
  array['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'application/pdf', 'font/woff2'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
