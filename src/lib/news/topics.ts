// Use only the headline for local topics. No inference about sentiment,
// materiality or future returns from isolated words.
const topics = [
  [
    "Results & guidance",
    /\b(earnings|profits?|results?|revenues?|sales|eps|forecasts?|guidance|outlook|margins?|quarterly|q[1-4])\b/i,
  ],
  ["Dividends & buybacks", /\b(dividends?|payouts?|buybacks?|repurchases?|stock split)\b/i],
  [
    "Deals & financing",
    /\b(mergers?|takeovers?|acquisitions?|acquir(?:e[sd]?|ing)|deals?|bonds?|financing|spin[- ]?off|debt|ipo)\b/i,
  ],
  [
    "Legal & policy",
    /\b(antitrust|regulators?|regulatory|investigations?|lawsuits?|appeals?|courts?|su(?:es?|ed|ing)|fines?|ruling|tariffs?|sanctions?)\b/i,
  ],
  [
    "Business updates",
    /\b(suppl(?:y|iers?)|products?|launch(?:es|ed)?|releases?|plants?|factories|production|manufacturing|layoffs?|workers?|jobs|ceo|cfo|recalls?|orders?)\b/i,
  ],
  [
    "Market commentary",
    /\b(price target|analysts?|estimates?|ratings?|shares?|stocks?|valuations?|investors?|wall street|upgrade[sd]?|downgrade[sd]?)\b/i,
  ],
] as const;
export function headlineTopic(title: string) {
  return topics.find(([, pattern]) => pattern.test(title))?.[0] ?? "Other headlines";
}
