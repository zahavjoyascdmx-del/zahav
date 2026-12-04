-- Ventas directas: desglose del costo sugerido (gramos × precio del oro del mes del proveedor + piedra/hechura).
-- Aditivo: columnas nuevas opcionales; el costo final sigue en direct_sales.costo y el dueño lo puede corregir.
alter table public.direct_sales add column if not exists gramos numeric;
alter table public.direct_sales add column if not exists proveedor_oro text;
alter table public.direct_sales add column if not exists costo_piedra numeric;
comment on column public.direct_sales.gramos is 'Gramos de oro de la pieza (para el costo sugerido)';
comment on column public.direct_sales.proveedor_oro is 'Proveedor del oro (gold_prices.proveedor) para el costo sugerido';
comment on column public.direct_sales.costo_piedra is 'Costo de piedra y hechura (para el costo sugerido)';
