-- Translations also translate the recipe's tags, one for each, in the same order. Translations made
-- before have none: their recipes are listed by /translate-recipes again, as tags are now part of the
-- text a translation is made from.
alter table recipe_translations add column tags text[] not null default '{}';
