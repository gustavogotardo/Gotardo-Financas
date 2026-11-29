-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'BALANCE_MISMATCH';

-- DropIndex
DROP INDEX "Transaction_accountId_idx";

-- DropIndex
DROP INDEX "Transaction_date_idx";

-- DropIndex
DROP INDEX "Transaction_familyId_idx";

-- CreateIndex
CREATE INDEX "Transaction_accountId_date_idx" ON "Transaction"("accountId", "date");
