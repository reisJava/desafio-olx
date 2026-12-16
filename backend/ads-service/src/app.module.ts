import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { AdsModule } from './ads/ads.module';
import { ModerationModule } from './moderation/moderation.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [PrismaModule, AdsModule, ModerationModule],
  controllers: [HealthController],
})
export class AppModule {}
