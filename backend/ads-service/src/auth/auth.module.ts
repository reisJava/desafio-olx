import { Module } from '@nestjs/common';
import { config } from '../config';
import { API_TOKEN, BearerAuthGuard } from './bearer-auth.guard';

@Module({
  providers: [
    BearerAuthGuard,
    {
      provide: API_TOKEN,
      useFactory: () => {
        if (!config.apiToken) throw new Error('Env var API_TOKEN must be set');
        return config.apiToken;
      },
    },
  ],
  exports: [BearerAuthGuard, API_TOKEN],
})
export class AuthModule {}
