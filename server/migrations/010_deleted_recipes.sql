-- A deleted recipe is kept for a day, hidden everywhere, so the deletion can be undone with
-- everything that belongs to it: ingredients, photo, translations and meal plan entries.
-- recipes.ts removes it for good after that.
alter table recipes add column deleted_at timestamptz;
create index on recipes (deleted_at) where deleted_at is not null;
