// Hand-picked peer groups for well-known US-listed companies. For anything
// else the peers agent asks the model to suggest peers, and then checks every
// suggestion against the SEC ticker list before using it.

const GROUPS: string[][] = [
  ["NVDA", "AMD", "AVGO", "INTC", "QCOM", "MRVL", "ARM"],
  ["TSM", "INTC", "SAMSUNG", "GFS", "UMC"],
  ["AAPL", "MSFT", "GOOGL", "AMZN", "META", "SONY"],
  ["MSFT", "GOOGL", "AMZN", "ORCL", "CRM", "IBM"],
  ["GOOGL", "META", "MSFT", "AMZN", "SNAP", "PINS"],
  ["META", "GOOGL", "SNAP", "PINS", "RDDT"],
  ["AMZN", "WMT", "COST", "TGT", "EBAY", "SHOP"],
  ["WMT", "COST", "TGT", "KR", "DG", "DLTR"],
  ["TSLA", "GM", "F", "RIVN", "LCID", "TM"],
  ["ORCL", "MSFT", "SAP", "CRM", "IBM", "NOW"],
  ["CRM", "NOW", "ADBE", "WDAY", "ORCL", "HUBS"],
  ["ADBE", "CRM", "INTU", "NOW", "ADSK"],
  ["NFLX", "DIS", "WBD", "PARA", "ROKU", "SPOT"],
  ["JPM", "BAC", "C", "WFC", "GS", "MS"],
  ["GS", "MS", "JPM", "SCHW", "BLK"],
  ["V", "MA", "AXP", "PYPL", "FI"],
  ["BRK-B", "MKL", "L", "CB"],
  ["XOM", "CVX", "COP", "OXY", "SHEL", "BP"],
  ["JNJ", "PFE", "MRK", "ABBV", "LLY", "BMY"],
  ["LLY", "NVO", "MRK", "PFE", "ABBV", "AZN"],
  ["UNH", "ELV", "CI", "HUM", "CVS", "CNC"],
  ["KO", "PEP", "KDP", "MNST", "CELH"],
  ["PG", "CL", "KMB", "CHD", "UL"],
  ["MCD", "SBUX", "CMG", "YUM", "QSR", "DPZ"],
  ["NKE", "LULU", "ADDYY", "UAA", "DECK"],
  ["BA", "AIR", "LMT", "RTX", "GD", "NOC"],
  ["CAT", "DE", "CNHI", "PCAR", "AGCO"],
  ["PLTR", "SNOW", "DDOG", "MDB", "CRWD"],
  ["CRWD", "PANW", "FTNT", "ZS", "S", "OKTA"],
  ["UBER", "LYFT", "DASH", "ABNB", "BKNG"],
  ["ABNB", "BKNG", "EXPE", "MAR", "HLT"],
  ["T", "VZ", "TMUS", "CMCSA", "CHTR"],
  ["HD", "LOW", "FND", "TSCO"],
  ["SMCI", "DELL", "HPE", "HPQ", "NTAP"],
  ["MU", "WDC", "STX", "SNDK"],
  ["ASML", "AMAT", "LRCX", "KLAC", "TER"],
  ["AMAT", "LRCX", "KLAC", "ASML", "TER"],
  ["COIN", "HOOD", "SCHW", "IBKR"],
  ["DIS", "NFLX", "CMCSA", "WBD", "PARA"],
];

export function curatedPeers(ticker: string, max = 5): string[] | undefined {
  const t = ticker.toUpperCase();
  const group = GROUPS.find((g) => g[0] === t) ?? GROUPS.find((g) => g.includes(t));
  if (!group) return undefined;
  return group.filter((x) => x !== t).slice(0, max);
}
