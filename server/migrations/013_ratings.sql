-- One rating per person and recipe, from 1 to 5 in half points. Stored in half points (2 to 10),
-- so 3.5 is exactly 7 and averages need no rounding fixes.
create table recipe_ratings (
  user_id uuid not null references users on delete cascade,
  recipe_id uuid not null references recipes on delete cascade,
  half_points smallint not null check (half_points between 2 and 10),
  rated_at timestamptz not null default now(),
  primary key (user_id, recipe_id)
);
create index on recipe_ratings (recipe_id);
