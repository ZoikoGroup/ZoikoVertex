/**
 * ISO 4217 reference data for the Release 1 currency set (spec §09).
 *
 * Versioned, static reference data. Exponents (minor units) follow the ISO 4217
 * list maintained by SIX; never assume two decimals. Only fiat currencies are
 * enabled for new conversions; crypto, metals, funds and obsolete codes are
 * rejected (aliases are never guessed).
 *
 * Adding a currency = add a row + bump CATALOG_VERSION + have Finance approve.
 */
export const CATALOG_VERSION = 'iso4217-r1-2026-12-23';

export interface CurrencyRef {
  code: string;
  numeric: string;
  exponent: number;
  name: string;
  enabled: boolean;
}

const ROWS: Array<[string, string, number, string]> = [
  ['USD', '840', 2, 'US Dollar'],
  ['EUR', '978', 2, 'Euro'],
  ['GBP', '826', 2, 'Pound Sterling'],
  ['CAD', '124', 2, 'Canadian Dollar'],
  ['AUD', '036', 2, 'Australian Dollar'],
  ['NZD', '554', 2, 'New Zealand Dollar'],
  ['JPY', '392', 0, 'Yen'],
  ['CHF', '756', 2, 'Swiss Franc'],
  ['CNY', '156', 2, 'Yuan Renminbi'],
  ['HKD', '344', 2, 'Hong Kong Dollar'],
  ['SGD', '702', 2, 'Singapore Dollar'],
  ['INR', '356', 2, 'Indian Rupee'],
  ['AED', '784', 2, 'UAE Dirham'],
  ['SAR', '682', 2, 'Saudi Riyal'],
  ['ZAR', '710', 2, 'Rand'],
  ['KES', '404', 2, 'Kenyan Shilling'],
  ['NGN', '566', 2, 'Naira'],
  ['MAD', '504', 2, 'Moroccan Dirham'],
  ['GHS', '936', 2, 'Ghana Cedi'],
  ['EGP', '818', 2, 'Egyptian Pound'],
  ['XAF', '950', 0, 'CFA Franc BEAC'],
  ['BRL', '986', 2, 'Brazilian Real'],
  ['MXN', '484', 2, 'Mexican Peso'],
  ['KRW', '410', 0, 'Won'],
  ['SEK', '752', 2, 'Swedish Krona'],
  ['NOK', '578', 2, 'Norwegian Krone'],
  ['DKK', '208', 2, 'Danish Krone'],
  ['PLN', '985', 2, 'Zloty'],
  ['KWD', '414', 3, 'Kuwaiti Dinar'],
  ['BHD', '048', 3, 'Bahraini Dinar'],
  ['OMR', '512', 3, 'Rial Omani'],
  ['JMD', '388', 2, 'Jamaican Dollar'],
];

const BY_CODE = new Map<string, CurrencyRef>(
  ROWS.map(([code, numeric, exponent, name]) => [code, { code, numeric, exponent, name, enabled: true }]),
);

export function listCurrencies(): CurrencyRef[] {
  return [...BY_CODE.values()];
}

/** Exact, case-sensitive ISO code lookup. 'usd' or provider aliases (e.g. CNH) are rejected. */
export function getCurrency(code: unknown): CurrencyRef | undefined {
  if (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code)) return undefined;
  return BY_CODE.get(code);
}

export function enabledCodes(): string[] {
  return listCurrencies().filter(c => c.enabled).map(c => c.code);
}
