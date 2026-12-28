export type Units = 'km' | 'mi';
export const KM_PER_MILE = 1.609344;

/**
 * Miles in the UK and the US, kilometres elsewhere. The user agent text does not say where someone is, so this goes by
 * the browser's time zone and language. Neither leaves the device. Language alone is not enough: many people outside
 * the US use a browser in American English.
 */
export function unitsFor(language: string, timeZone = ''): Units {
  if (/^(Europe\/(London|Belfast|Jersey|Guernsey|Isle_of_Man)|GB)$/.test(timeZone)) return 'mi';
  const region = /[-_]([A-Z]{2})\b/i.exec(language)?.[1].toUpperCase();
  const nowhere = !timeZone || /^(Etc\/|UTC|GMT)/.test(timeZone); // some browsers hide the time zone
  if (region === 'US') return nowhere || /^(America|Pacific|US)\//.test(timeZone) ? 'mi' : 'km';
  return region === 'GB' && nowhere ? 'mi' : 'km';
}
export const detectUnits = () => unitsFor(navigator.language ?? '', Intl.DateTimeFormat().resolvedOptions().timeZone);

export function distance(km: number, units: Units): string {
  const n = units === 'mi' ? km / KM_PER_MILE : km;
  return `${n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString('en-GB')} ${units}`;
}
