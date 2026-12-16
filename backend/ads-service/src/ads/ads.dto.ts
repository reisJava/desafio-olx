import type { z } from 'zod';
import type { Ad, AdStatus } from './ads.repository';
import type { Category, listQuerySchema, newAdSchema } from './validation';

export type CreateAdRequest = z.infer<typeof newAdSchema>;

export type ListAdsRequest = z.infer<typeof listQuerySchema>;

export interface AdResponse {
  id: string;
  title: string;
  description: string;
  price: number;
  category: Category;
  images: string[];
  status: AdStatus;
  rejectionReason: string | null;
}

export interface AdPageResponse {
  data: AdResponse[];
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export function toAdResponse(ad: Ad): AdResponse {
  return {
    id: ad.externalId,
    title: ad.title,
    description: ad.description,
    price: ad.price,
    category: ad.category,
    images: ad.images,
    status: ad.status,
    rejectionReason: ad.rejectionReason,
  };
}

export function toAdPageResponse({ items, pagination }: { items: Ad[]; pagination: AdPageResponse['pagination'] }): AdPageResponse {
  return { data: items.map(toAdResponse), pagination };
}
