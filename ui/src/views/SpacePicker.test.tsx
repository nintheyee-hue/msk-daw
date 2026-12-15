import { describe, expect, it } from 'vitest';
import { groupColor, wavePath } from './SpacePicker';

describe('sound cards', () => {
  it('colours drum folders by what they hold and others by family', () => {
    expect(groupColor('Kicks', 'smp')).toBe('#e9b872');
    expect(groupColor('Snares', 'smp')).toBe('#d4537e');
    expect(groupColor('Claps', 'smp')).toBe('#d4537e');
    expect(groupColor('Open hats', 'smp')).toBe('#5dcaa5');
    expect(groupColor('808', 'smp')).toBe('#7f77dd');
    expect(groupColor('VST3', 'vst')).toBe('#7dd3fc');
  });

  it('draws a closed waveform scaled to its loudest peak, and nothing for silence of length 0', () => {
    expect(wavePath([])).toBe('');
    const d = wavePath([-0.5, 0.5, -0.25, 0.25]);
    expect(d.startsWith('M0.0 2.0')).toBe(true); // the loudest peak reaches the top margin
    expect(d.endsWith('Z')).toBe(true);
    expect(d.split('L').length).toBe(100); // 50 columns, top and bottom
  });
});
