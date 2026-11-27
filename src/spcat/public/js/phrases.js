/*
 * The cat's vocabulary, grouped by situation (same lines as the original).
 */

export const IDLE = ['mrrp?', 'is that a potato…', 'purrr…', '*sniff sniff*', 'hungry…'];
export const WIDE = ['!!', 'ooh…', '*stares*'];
export const EATING = ['nom nom', 'purrrr', 'so warm…', 'more please', 'mmm'];
export const NOM = ['nom', 'nom nom', 'munch', 'mmm'];
export const PET_FX = ['♡', '♡', 'mofu~', 'purr~', 'fuwa…', '♡'];
export const PET_BUBBLE = ['purrr~', 'mofu mofu…', 'nyaa~ ♡', 'more pats pls', '*melts*', 'do not stop.'];
export const STEAL_TAKEN = ['m-my potato…', 'give it back… 🥺', 'nooo…', '*sniffle*'];
export const STEAL_GIVEN = ['uwu ♡', 'potato!! ♡', 'never again pls'];

export const pick = (list) => list[Math.floor(Math.random() * list.length)];
