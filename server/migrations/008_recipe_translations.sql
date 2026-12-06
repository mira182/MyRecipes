-- The language a recipe is written in, set when it's first translated with /translate-recipes.
alter table recipes add column language text check (language in ('en', 'cs'));

-- A recipe's title, ingredient texts and steps in another language. text_hash is the hash of the
-- recipe's own texts it was made from: after the recipe's text changes, the translation is out of
-- date and the original is shown until it's translated again.
create table recipe_translations (
  recipe_id uuid not null references recipes on delete cascade,
  language text not null check (language in ('en', 'cs')),
  title text not null,
  ingredients jsonb not null,
  steps text[] not null,
  text_hash text not null,
  primary key (recipe_id, language)
);
