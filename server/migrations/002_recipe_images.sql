-- Images are stored in the database so that backups include them. They have their own
-- table so that loading the recipe list never reads image data.
create table recipe_images (
  recipe_id uuid primary key references recipes on delete cascade,
  -- Changes with every upload. It's part of the image address, so a new photo shows up immediately.
  version uuid not null default gen_random_uuid(),
  full_size bytea not null,
  thumbnail bytea not null
);
