-- Links between a part of a recipe's ingredients, such as "Omáčka:", and the sauce saved as a recipe
-- of its own, set by hand where the automatic match (shared/src/sauces.ts) is wrong. A row with no
-- sauce means the part links to nothing. Parts without a row are still matched automatically.
create table recipe_sauce_links (
  recipe_id uuid not null references recipes on delete cascade,
  section text not null,
  sauce_id uuid references recipes on delete cascade,
  primary key (recipe_id, section)
);
create index on recipe_sauce_links (sauce_id);
