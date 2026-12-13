import { Prisma } from '../../generated/prisma-app/client';

// Transactions that can change USER_ROLE, USER_ACCOUNT.status, ROLE.status, or
// ROLE_PERMISSION must acquire this lock before checking last-role/admin predicates.
// M03 account/assignment and M04 permission-mapping writers share this lock so
// their post-state checks cannot race one another.
export async function lockRoleIntegrityInvariants(
  transaction: Prisma.TransactionClient,
): Promise<void> {
  // pg_advisory_xact_lock() returns void, which Prisma $queryRaw cannot
  // deserialize ("Failed to deserialize column of type 'void'").
  // CAST to text so the lock call yields a single selectable string column.
  await transaction.$queryRaw<Array<{ locked: string }>>(
    Prisma.sql`SELECT pg_advisory_xact_lock(1295208754::bigint)::text AS locked`,
  );
}
