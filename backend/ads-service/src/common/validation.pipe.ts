import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { ValidationResult } from '../ads/validation';

/** Executa uma das funções validate*; se falhar, responde 400 no formato de erro da API. */
export class ValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly validate: (input: unknown) => ValidationResult<T>) {}

  transform(input: unknown): T {
    const result = this.validate(input);
    if (!result.ok) throw new BadRequestException({ error: 'validation_error', details: result.errors });
    return result.value;
  }
}
