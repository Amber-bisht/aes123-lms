import { PrismaClient } from '@prisma/client';

// One shared client (and connection pool) for the whole service.
export const prisma = new PrismaClient();
