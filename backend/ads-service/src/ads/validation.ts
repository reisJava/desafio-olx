import { z } from 'zod';

export const CATEGORIES = ['eletronicos', 'moveis', 'veiculos', 'imoveis', 'esportes', 'colecionaveis'] as const;
export type Category = (typeof CATEGORIES)[number];

export type FieldError = { field: string; message: string };
export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

const titleLength = 'must have between 10 and 100 characters';

export const newAdSchema = z.object({
  title: z.string().trim().min(10, titleLength).max(100, titleLength),
  description: z.string().trim().min(1, 'is required').max(5000),
  price: z
    .number()
    .positive('must be greater than zero')
    .max(9_999_999_999.99)
    .multipleOf(0.01, 'must have at most 2 decimal places'),
  category: z.enum(CATEGORIES),
  images: z
    .array(z.url({ protocol: /^https?$/, error: 'must be an http(s) URL' }).max(2048))
    .min(1, 'must have at least 1 image')
    .max(10),
});

export function toFieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message }));
}

export const listQuerySchema = z.object({
  category: z.enum(CATEGORIES).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'failed']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function validate<T>(schema: z.ZodType<T>, input: unknown): ValidationResult<T> {
  const parsed = schema.safeParse(input);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, errors: toFieldErrors(parsed.error) };
}

export const validateNewAd = (input: unknown) => validate(newAdSchema, input);
export const validateListQuery = (input: unknown) => validate(listQuerySchema, input);
