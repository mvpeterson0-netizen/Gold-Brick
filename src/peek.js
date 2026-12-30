// "Who would you pick?": a deliberately blurry page view range for a name, never the number itself.
export const PEEK_LIMIT = 1;
export const turnId = (game) => `${game.round}:${game.wall.length}:${game.turn}`;

// Two significant figures.
const tidy = (n) => {
  if (n < 100) return Math.round(n / 10) * 10;
  const unit = 10 ** (Math.floor(Math.log10(n)) - 1);
  return Math.round(n / unit) * unit;
};

// a and b are two numbers from 0 to 1. Each end is stretched separately,
// so the true count is not reliably in the middle.
export function blur(views, a, b) {
  const base = Math.max(views, 100);
  return { lo: views < 200 ? 0 : tidy(base / (1.25 + a * 1.25)), hi: tidy(base * (1.25 + b * 1.25)) };
}
