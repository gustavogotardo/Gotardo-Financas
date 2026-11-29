-- Backfill (revisão #8): o saldo inicial e o ajuste de saldo eram criados pelo
-- frontend como transações MANUAL comuns com estas duas descrições exatas
-- (account-form.tsx e accounts-section.tsx). Passam a ser ADJUSTMENT, que fica
-- fora dos relatórios. Só MANUAL com a descrição idêntica: uma transação
-- importada ou com outra grafia é mantida como está.
--
-- Fica numa migração separada da que cria o valor do enum: o Postgres não deixa
-- usar um valor novo de enum na mesma transação em que ele foi adicionado.
UPDATE "Transaction"
SET "source" = 'ADJUSTMENT'
WHERE "source" = 'MANUAL'
  AND "description" IN ('Saldo inicial', 'Ajuste de saldo');
