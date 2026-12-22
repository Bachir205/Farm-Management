begin;

-- One phone has one push token, whoever is signed in on it. When a person signs
-- out without a connection, the registration of that person stays here, and the
-- phone would go on getting the reminders of a farm its next user may not be
-- of. So a token that is registered leaves the registrations of anyone else.
--
-- Nothing is removed by this migration: the server cannot tell which of two
-- people has the phone today. The app registers the phone again each time it is
-- opened, and that settles it.
create index push_tokens_token on public.push_tokens (token);

-- With the rights of its owner: a person sees and removes only the
-- registrations of their own account. Only the holder of a token can name it.
create function private.release_push_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_tokens where token = new.token and user_id <> new.user_id;
  return null;
end;
$$;
revoke all on function private.release_push_token() from public, anon, authenticated, service_role;

create trigger push_tokens_release after insert or update of token on public.push_tokens
  for each row execute function private.release_push_token();

commit;
