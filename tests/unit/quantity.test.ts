import { describe, expect, it } from 'vitest';
import { clock, durations, scaleText } from '../../src/lib/quantity.ts';

describe('scaling quantities', () => {
  it.each([
    ['3 œufs', 2, '6 œufs'],
    ['1 gros oignon', 2, '2 gros oignons'],
    ['1 œuf pour dorer', 3, '3 œufs pour dorer'],
    ['2 gousses d’ail hachées', 0.5, '1 gousse d’ail hachée'],
    ['1 piment oiseau', 2, '2 piments oiseaux'],
    ['½ l de lait', 2, '1 l de lait'],
    ['¼ l de lait', 0.5, '⅛ l de lait'],
    ['12,5 cl de lait', 2, '25 cl de lait'],
    ['1 paquet ½ de sucre', 2, '3 paquets de sucre'],
    ['3 ou 4 courgettes', 2, '6 ou 8 courgettes'],
    ['≈ 20-25 biscuits', 2, '≈ 40-50 biscuits'],
    ['2 œufs (+ 1 pour dorer)', 2, '4 œufs (+ 2 pour dorer)'],
    ['500 g de farine T45', 3, '1½ kg de farine T45'],
    ['60 cl de bouillon', 2, '1,2 l de bouillon'],
    ["jus d'1 citron vert", 2, 'jus de 2 citrons verts'],
    ['1 rôti de 600 g', 2, '2 rôtis de 600 g'],
    ['jus de 2 citrons', 2, 'jus de 4 citrons'],
  ])('%s × %d is %s', (text, factor, expected) => {
    expect(scaleText(text, factor)).toBe(expected);
  });

  it.each([
    'vin à 13°',
    'comté 18 mois',
    'farine type 00',
    '250 g par personne',
    'lait entier (th. 4)',
    'sel, poivre',
  ])('leaves "%s" alone', (text) => {
    expect(scaleText(text, 2)).toBe(text);
  });
});

describe('durations in a step', () => {
  const found = (text: string) =>
    durations(text).flatMap((part) => (typeof part === 'string' ? [] : [part.seconds / 60]));

  it('reads minutes, hours and the shorter end of a range', () => {
    expect(found('Cuire 20 à 25 min à 180 °C, puis 1 h 30, puis 5-10 min.')).toEqual([20, 90, 5]);
    expect(found('Mixer 1 min 30 à vitesse 5.')).toEqual([1.5]);
  });

  it('ignores temperatures, seconds and waits too long for a timer', () => {
    expect(found('30 s à 85 °C, une nuit, 24 h au frais, 4 h à feu doux')).toEqual([]);
  });

  it('keeps every word of the step', () => {
    const text = 'Cuire 20 min, retourner, 5 min encore.';
    const parts = durations(text).map((part) => (typeof part === 'string' ? part : part.text));
    expect(parts.join('')).toBe(text);
  });

  it('shows the time left', () => {
    expect([clock(90), clock(4500), clock(5)]).toEqual(['1:30', '1:15:00', '0:05']);
  });
});
