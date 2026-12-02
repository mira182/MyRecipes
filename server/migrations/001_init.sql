create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  calorie_goal integer not null default 2000,
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table households (
  id uuid primary key default gen_random_uuid(),
  name text not null
);
-- user_id is the primary key because a person can be in only one household.
create table household_members (
  user_id uuid primary key references users on delete cascade,
  household_id uuid not null references households on delete cascade,
  role text not null check (role in ('owner', 'member')),
  joined_at timestamptz not null default now()
);
create index on household_members (household_id);
create table household_invites (
  code_hash text primary key,
  household_id uuid not null references households on delete cascade,
  expires_at timestamptz not null
);

create table foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  name text not null,
  basis text not null check (basis in ('g', 'ml')),
  kcal double precision not null check (kcal >= 0),
  protein double precision,
  carbs double precision,
  fat double precision,
  density double precision check (density > 0),
  piece_grams double precision check (piece_grams > 0),
  source text not null check (source in ('manual', 'usda', 'off')),
  source_id text
);
create index on foods (user_id);

create table recipes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users on delete cascade,
  -- The specific household it's shared with. Null means private. Storing the household
  -- rather than a flag means joining another one never exposes old recipes.
  household_id uuid references households on delete set null,
  title text not null,
  category text not null,
  meals text[] not null,
  tags text[] not null,
  servings double precision not null check (servings > 0),
  minutes integer,
  source_url text,
  steps text[] not null,
  updated_at timestamptz not null default now()
);
create index on recipes (owner_id);
create index on recipes (household_id);
create table recipe_ingredients (
  recipe_id uuid not null references recipes on delete cascade,
  position integer not null,
  name text not null,
  amount double precision check (amount > 0),
  unit text check (unit in ('g', 'ml', 'pc')),
  note text not null,
  food_id uuid references foods,
  ignore_calories boolean not null,
  primary key (recipe_id, position)
);
create index on recipe_ingredients (food_id);

create table plan_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  date date not null,
  meal text not null check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  recipe_id uuid not null references recipes on delete cascade,
  servings double precision not null check (servings > 0),
  created_at timestamptz not null default now()
);
create index on plan_entries (user_id, date);

-- Each item belongs to either one person or one household.
create table shopping_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users on delete cascade,
  household_id uuid references households on delete cascade,
  name text not null,
  amount double precision,
  unit text check (unit in ('g', 'ml', 'pc')),
  checked boolean not null default false,
  created_at timestamptz not null default now(),
  check ((user_id is null) <> (household_id is null))
);
create index on shopping_items (user_id);
create index on shopping_items (household_id);
