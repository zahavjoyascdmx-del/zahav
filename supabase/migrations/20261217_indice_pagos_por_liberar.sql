-- "Dinero por liberar" del Resumen: sin índice la base descomprimía el JSON completo de cada pago (~2.7 s → 0.4 ms).
create index if not exists meli_payments_por_liberar_idx
  on public.meli_payments ((raw->>'money_release_status'))
  where status = 'approved';
analyze public.meli_payments;
