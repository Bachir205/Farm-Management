insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sheep-photos', 'sheep-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- CASE keeps malformed paths out of the UUID cast regardless of planner order.
create policy sheep_photo_select on storage.objects for select to authenticated
  using (
  bucket_id = 'sheep-photos' and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_farm_member(((storage.foldername(name))[1])::uuid)
    else false
  end
);

create policy sheep_photo_insert on storage.objects for insert to authenticated
  with check (
  bucket_id = 'sheep-photos' and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_farm_member(((storage.foldername(name))[1])::uuid)
    else false
  end
);

create policy sheep_photo_update on storage.objects for update to authenticated
  using (
  bucket_id = 'sheep-photos' and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_farm_member(((storage.foldername(name))[1])::uuid)
    else false
  end
);

create policy sheep_photo_delete on storage.objects for delete to authenticated
  using (
  bucket_id = 'sheep-photos' and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.is_farm_member(((storage.foldername(name))[1])::uuid)
    else false
  end
);
