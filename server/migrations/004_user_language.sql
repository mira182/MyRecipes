-- The language chosen in Settings, so tools such as /youtube-recipe can write recipes in it.
alter table users add column language text check (language in ('en', 'cs'));
