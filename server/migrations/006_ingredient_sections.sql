-- The part of the recipe an ingredient belongs to, such as "Sauce". Empty when the recipe has no parts.
alter table recipe_ingredients add column section text not null default '';
