const { PrismaClient } = require('@prisma/client');

const prisma = globalThis.__jahzPrisma || new PrismaClient();
if (!globalThis.__jahzPrisma) {
  globalThis.__jahzPrisma = prisma;
}

module.exports = prisma;
