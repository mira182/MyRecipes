-- A key that lets /youtube-recipe save recipes into this account over HTTPS. Stored only as a hash.
alter table users add column import_key_hash text unique;
