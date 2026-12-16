import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AdsRepository } from '../ads/ads.repository';
import { validateNewAd } from '../ads/validation';
import { PrismaService } from '../prisma/prisma.service';

const seedFile = process.env.SEED_FILE ?? join(__dirname, '../../../api-mock/seed/ads.json');

interface SeedAd {
  id: number;
  title: string;
  description: string;
  price: number;
  category: string;
  created_at: string;
}

async function seed(): Promise<void> {
  const prisma = new PrismaService();
  const repo = new AdsRepository(prisma);
  try {
    if (!(await repo.isEmpty())) {
      console.log('Database already has ads; skipping seed.');
      return;
    }
    const { ads } = JSON.parse(await readFile(seedFile, 'utf8')) as { ads: SeedAd[] };
    let inserted = 0;
    for (const raw of ads) {
      const parsed = validateNewAd({ ...raw, images: [`https://picsum.photos/seed/ad-${raw.id}/600/400`] });
      if (!parsed.ok) {
        console.warn(`Skipping seed ad ${raw.id}: ${JSON.stringify(parsed.errors)}`);
        continue;
      }
      await repo.create({ ...parsed.value, createdAt: new Date(raw.created_at) });
      inserted++;
    }
    console.log(`Seeded ${inserted}/${ads.length} ads as pending moderation.`);
  } finally {
    await prisma.$disconnect();
  }
}

void seed();
