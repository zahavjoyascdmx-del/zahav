-- La churumbela de zirconia que se vende es la de 1.5mm (publicación activa MLM2456121681); las de 2mm ya están cerradas.
-- Las reglas de catálogo siguen al producto si se renombra (antes el rename fallaba por la llave foránea por nombre).
alter table public.product_rules drop constraint if exists product_rules_product_name_fkey,
  add constraint product_rules_product_name_fkey foreign key (product_name) references public.products(name) on update cascade;
update public.products set name = 'Churumbela 10k 1.5mm' where name = 'Churumbela 10k 2mm';
