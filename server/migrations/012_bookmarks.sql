-- Each person's bookmarks: recipes they want to try, kept apart from favourites.
create table recipe_bookmarks (
  user_id uuid not null references users on delete cascade,
  recipe_id uuid not null references recipes on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, recipe_id)
);
create index on recipe_bookmarks (recipe_id);
