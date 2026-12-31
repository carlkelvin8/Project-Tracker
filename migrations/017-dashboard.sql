/* The dashboard: the company's numbers on one page. Its right is its own, so that admins can say who opens it. Each part
   of it still shows only to those who may see its area. */
insert into areas (key, place) values ('dashboard', 0);
insert into rights (position, area, level)
  select key, 'dashboard', 1 from positions where key in ('ceo', 'coo', 'cto', 'cmo', 'cfo')
  on conflict do nothing;
