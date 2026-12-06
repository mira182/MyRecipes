-- Foods the user added in Settings whose calories are never counted, on top of the built-in spices, salt and water.
alter table users add column calorie_free text[] not null default '{}';
