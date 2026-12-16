import { Logger } from '@nestjs/common';
import { afterAll, beforeEach } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service';

Logger.overrideLogger(false);

export function useTestDatabase(): PrismaService {
  const prisma = new PrismaService();
  beforeEach(() => prisma.$executeRawUnsafe('TRUNCATE ads'));
  afterAll(() => prisma.$disconnect());
  return prisma;
}

export const validAd = {
  title: 'Bicicleta aro 29 Shimano',
  description: 'Freio a disco, 21 marchas.',
  price: 1250,
  category: 'esportes' as const,
  images: ['https://example.com/bike.jpg'],
};
