import { describe, expect, it } from 'vitest';
import { validateNewAd } from '../src/ads/validation';

const valid = {
  title: 'Bicicleta aro 29 Shimano',
  description: 'Freio a disco, 21 marchas.',
  price: 1250,
  category: 'esportes',
  images: ['https://example.com/bike.jpg'],
};

const errorFields = (input: unknown) => {
  const result = validateNewAd(input);
  return result.ok ? [] : result.errors.map((e) => e.field);
};

describe('Regra: um anúncio novo precisa de dados válidos', () => {
  it('aceita um anúncio completo e válido', () => {
    expect(validateNewAd(valid)).toEqual({ ok: true, value: valid });
  });

  describe('título entre 10 e 100 caracteres', () => {
    it.each([
      ['10 caracteres', 'a'.repeat(10)],
      ['100 caracteres', 'a'.repeat(100)],
    ])('aceita %s', (_name, title) => {
      expect(validateNewAd({ ...valid, title }).ok).toBe(true);
    });

    it.each([
      ['9 caracteres', 'a'.repeat(9)],
      ['101 caracteres', 'a'.repeat(101)],
      ['só tem tamanho por causa de espaços nas pontas', '     abcde     '],
      ['ausente', undefined],
    ])('recusa título com %s', (_name, title) => {
      expect(errorFields({ ...valid, title })).toEqual(['title']);
    });

    it('guarda o título sem os espaços das pontas', () => {
      const result = validateNewAd({ ...valid, title: '  Bicicleta aro 29  ' });
      expect(result.ok && result.value.title).toBe('Bicicleta aro 29');
    });
  });

  describe('preço maior que zero, em reais', () => {
    it.each([
      ['zero', 0],
      ['negativo', -10],
      ['texto', '100'],
      ['mais de 2 casas decimais', 10.001],
    ])('recusa preço %s', (_name, price) => {
      expect(errorFields({ ...valid, price })).toEqual(['price']);
    });

    it('aceita centavos', () => {
      expect(validateNewAd({ ...valid, price: 395.71 }).ok).toBe(true);
    });
  });

  describe('categoria entre as aceitas pela moderação', () => {
    it.each(['eletronicos', 'moveis', 'veiculos', 'imoveis', 'esportes', 'colecionaveis'])('aceita %s', (category) => {
      expect(validateNewAd({ ...valid, category }).ok).toBe(true);
    });

    it('recusa categoria desconhecida', () => {
      expect(errorFields({ ...valid, category: 'moda' })).toEqual(['category']);
    });
  });

  describe('ao menos 1 imagem, como URL http(s)', () => {
    it.each([
      ['lista vazia', []],
      ['ausente', undefined],
    ])('recusa imagens: %s', (_name, images) => {
      expect(errorFields({ ...valid, images })).toEqual(['images']);
    });

    it('recusa URL que não é http(s), indicando qual', () => {
      expect(errorFields({ ...valid, images: ['https://ok.com/a.jpg', 'ftp://x.com/b.jpg'] })).toEqual(['images.1']);
    });
  });

  it('exige descrição', () => {
    expect(errorFields({ ...valid, description: '   ' })).toEqual(['description']);
  });

  it('aponta todos os campos inválidos de uma vez', () => {
    expect(errorFields({ title: 'curto', price: 0, category: 'x', images: [] }).sort()).toEqual(
      ['category', 'description', 'images', 'price', 'title'],
    );
  });

  it('recusa corpo que não é objeto', () => {
    expect(validateNewAd('texto').ok).toBe(false);
  });
});
