-- Each person's own favourites, and when they cooked a recipe, for "last cooked" and sorting.
create table recipe_favourites (
  user_id uuid not null references users on delete cascade,
  recipe_id uuid not null references recipes on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, recipe_id)
);
create index on recipe_favourites (recipe_id);
create table recipe_cooked (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  recipe_id uuid not null references recipes on delete cascade,
  cooked_at timestamptz not null default now()
);
create index on recipe_cooked (user_id, recipe_id, cooked_at);
create index on recipe_cooked (recipe_id);
