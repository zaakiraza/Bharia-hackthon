import { describe, it, expect } from 'vitest';
import en from '../../web/src/i18n/en.js';
import ur from '../../web/src/i18n/ur.js';
import { translate, format } from '../../web/src/i18n/index.jsx';
import { MENU } from '../../web/src/lib/auth.jsx';

describe('translations', () => {
  it('Urdu has every English key', () => {
    expect(Object.keys(en).filter((k) => !(k in ur))).toEqual([]);
    expect(Object.keys(ur).filter((k) => !(k in en))).toEqual([]);
  });
  it('placeholders match in both languages', () => {
    const ph = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of Object.keys(en)) expect(ph(ur[k]), k).toBe(ph(en[k]));
  });
  it('every menu item and section has a label', () => {
    for (const m of MENU) {
      expect(en[`nav.${m.to}`], m.to).toBeTruthy();
      if (m.section) expect(en[`section.${m.section}`]).toBeTruthy();
    }
  });
  it('format and fallback', () => {
    expect(format('Hi {name}', { name: 'Ali' })).toBe('Hi Ali');
    expect(translate('ur', 'myday.parcels', { n: 5 })).toBe('تقریباً 5 پارسل');
    expect(translate('ur', 'no.such.key')).toBe('no.such.key');
    expect(translate('xx', 'login.title')).toBe('Sign in');
  });
});
