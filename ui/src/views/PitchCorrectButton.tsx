// The built-in "Pitch Correct" button was removed: tuning is done with the user's own plugin
// (Auto-Tune etc.) placed on a mixer insert, like in FL Studio. Kept as an empty component so the
// Pitch editor that mounts it keeps compiling.
import type { Id } from '../api/types';

export function PitchCorrectButton(_props: { insert: () => Id | null; keyScale?: () => { key: number; scale: number } }) {
  return null;
}
