import { Prisma } from '../../generated/prisma-app/client';

// Every transaction that can change USER_ROLE, USER_ACCOUNT.status, or ROLE.status
// must acquire this same lock before checking last-role/last-admin predicates.
// M03 assignment/account lifecycle writers must acquire this lock before predicate checks.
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
