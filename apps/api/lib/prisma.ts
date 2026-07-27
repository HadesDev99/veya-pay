import { PrismaClient } from "@prisma/client";

// Singleton Prisma client — tránh tạo nhiều connection khi Next.js hot-reload
// ở dev. Route handlers chạy Node runtime nên dùng được @prisma/client bình
// thường (khác với middleware.ts chạy Edge runtime).

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
