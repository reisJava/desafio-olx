import { Body, Controller, Get, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { BearerAuthGuard } from '../auth/bearer-auth.guard';
import { ValidationPipe } from '../common/validation.pipe';
import {
  type AdPageResponse,
  type AdResponse,
  type CreateAdRequest,
  type ListAdsRequest,
  toAdPageResponse,
  toAdResponse,
} from './ads.dto';
import { ApiCreateAd, ApiGetAd, ApiListAds } from './ads.openapi';
import { AdsService } from './ads.service';
import { validateListQuery, validateNewAd } from './validation';

/** Só HTTP: valida a requisição, delega ao AdsService e converte o resultado num objeto de resposta. */
@ApiTags('Anúncios')
@Controller('v1/ads')
export class AdsController {
  constructor(private readonly ads: AdsService) {}

  @Post()
  @UseGuards(BearerAuthGuard)
  @ApiCreateAd()
  async create(
    @Body(new ValidationPipe(validateNewAd)) input: CreateAdRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AdResponse> {
    const ad = toAdResponse(await this.ads.create(input));
    reply.header('Location', `/v1/ads/${ad.id}`);
    return ad;
  }

  @Get()
  @ApiListAds()
  async list(@Query(new ValidationPipe(validateListQuery)) query: ListAdsRequest): Promise<AdPageResponse> {
    return toAdPageResponse(await this.ads.list(query));
  }

  @Get(':id')
  @ApiGetAd()
  async findById(@Param('id') id: string): Promise<AdResponse> {
    return toAdResponse(await this.ads.findByExternalId(id));
  }
}
