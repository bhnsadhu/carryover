-- Whether a calendar has ever come with real titles. If they all turn into "Busy" one day, Outlook has
-- started to publish less than before, and the copies are better left as they are.
alter table sources add column has_titles boolean not null default false;
