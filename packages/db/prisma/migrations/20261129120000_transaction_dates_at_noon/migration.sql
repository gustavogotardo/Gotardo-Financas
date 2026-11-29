-- Revisão #h: a data de uma transação é um dia de calendário, gravado às 12:00 UTC.
-- A coluna é timestamp(3) sem fuso e guarda UTC (convenção do Prisma). Para cada
-- linha fora do meio-dia: UTC -> horário de Brasília -> dia -> 12:00 desse dia.
-- Ex.: 01/12 02:30 UTC (30/11 23:30 em Brasília) vira 30/11 12:00.
UPDATE "Transaction"
SET "date" = ((("date" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo')::date + TIME '12:00')
WHERE "date"::time <> TIME '12:00';
