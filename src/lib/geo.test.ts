import { describe, it, expect } from 'vitest';
import { limpiarDireccion, decodificarAlturaAgresiva } from './geo';

describe('decodificarAlturaAgresiva', () => {
  it('quita el sufijo de Local (L)', () => {
    expect(decodificarAlturaAgresiva('741L')).toBe('741');
    expect(decodificarAlturaAgresiva('741LOC')).toBe('741');
  });

  it('decodifica la A intercalada como dígito 5', () => {
    expect(decodificarAlturaAgresiva('2A5')).toBe('255');
  });

  it('quita ceros a la izquierda', () => {
    expect(decodificarAlturaAgresiva('0510')).toBe('510');
  });

  it('devuelve null ante doble A (ilegible)', () => {
    expect(decodificarAlturaAgresiva('02AA1')).toBeNull();
  });

  it('no decodifica una letra suelta sin dígitos (departamento A)', () => {
    expect(decodificarAlturaAgresiva('A')).toBeNull();
  });
});

describe('limpiarDireccion', () => {
  it('normaliza AVENIDA/AVDA a AV.', () => {
    expect(limpiarDireccion('AVENIDA SANTA FE 1234')).toBe('AV. SANTA FE 1234');
    expect(limpiarDireccion('AVDA. CORRIENTES 348')).toBe('AV. CORRIENTES 348');
  });

  it('quita el prefijo CALLE', () => {
    expect(limpiarDireccion('CALLE 48')).toBe('48');
  });

  it('corrige PENA a PEÑA', () => {
    expect(limpiarDireccion('PENA 500')).toBe('PEÑA 500');
  });

  it('decodifica artefactos de encoding', () => {
    expect(limpiarDireccion('ESPA├æA')).toBe('ESPAÑA');
  });

  it('devuelve cadena vacía para entrada vacía o nula', () => {
    expect(limpiarDireccion('')).toBe('');
    expect(limpiarDireccion(null)).toBe('');
    expect(limpiarDireccion(undefined)).toBe('');
  });
});
