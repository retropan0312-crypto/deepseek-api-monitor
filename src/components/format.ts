export function formatUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 1 ? 4 : 2
  }).format(value);
}

export function formatCny(value: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: value < 1 ? 4 : 2
  }).format(value);
}

export function formatSpend(usd: number, cny?: number): string {
  if ((cny ?? 0) > 0) return formatCny(cny ?? 0);
  return formatUsd(usd);
}

export function formatBalance(currency: string, value: string): string {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return `${currency} ${value}`;

  if (currency === "CNY") return formatCny(numericValue);
  if (currency === "USD") return formatUsd(numericValue);

  return `${currency} ${new Intl.NumberFormat("en-US", {
    maximumFractionDigits: numericValue < 1 ? 4 : 2
  }).format(numericValue)}`;
}

export function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2
  }).format(value);
}

export function formatInteger(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

export function shortDate(value: string): string {
  const [, month, day] = value.split("-");
  return `${Number(month)}/${Number(day)}`;
}
