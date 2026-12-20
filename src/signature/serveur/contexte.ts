/** Règles pures : appareil / système / navigateur d'après le User-Agent, e-mail masqué, dates à l'heure de Paris. */

export type Appareil = { appareil: 'Ordinateur' | 'Téléphone' | 'Tablette'; os: string; navigateur: string }

export function analyserUserAgent(ua: string): Appareil {
  const u = ua || ''
  let appareil: Appareil['appareil'] = 'Ordinateur'
  if (/iPad|Tablet|(?:Android(?!.*Mobile))/i.test(u)) appareil = 'Tablette'
  else if (/iPhone|iPod|Android.*Mobile|Mobile/i.test(u)) appareil = 'Téléphone'

  let os = 'Inconnu'
  let m: RegExpExecArray | null
  if ((m = /iPhone OS (\d+)|CPU OS (\d+)/.exec(u))) os = `iOS ${m[1] ?? m[2]}`
  else if (/iPad/.test(u)) os = 'iPadOS'
  else if ((m = /Android (\d+)/.exec(u))) os = `Android ${m[1]}`
  else if ((m = /Windows NT (\d+\.\d+)/.exec(u))) os = m[1] === '10.0' ? 'Windows 10/11' : `Windows NT ${m[1]}`
  else if ((m = /Mac OS X (\d+)[_.](\d+)/.exec(u))) os = `macOS ${m[1]}.${m[2]}`
  else if (/CrOS/.test(u)) os = 'ChromeOS'
  else if (/Linux/.test(u)) os = 'Linux'

  let navigateur = 'Inconnu'
  if ((m = /Edg(?:e|A|iOS)?\/(\d+)/.exec(u))) navigateur = `Edge ${m[1]}`
  else if ((m = /OPR\/(\d+)|Opera\/(\d+)/.exec(u))) navigateur = `Opera ${m[1] ?? m[2]}`
  else if ((m = /SamsungBrowser\/(\d+)/.exec(u))) navigateur = `Samsung Internet ${m[1]}`
  else if ((m = /Firefox\/(\d+)|FxiOS\/(\d+)/.exec(u))) navigateur = `Firefox ${m[1] ?? m[2]}`
  else if ((m = /CriOS\/(\d+)/.exec(u))) navigateur = `Chrome Mobile ${m[1]}`
  else if ((m = /Chrome\/(\d+)/.exec(u))) navigateur = `Chrome${appareil === 'Ordinateur' ? '' : ' Mobile'} ${m[1]}`
  else if ((m = /Version\/(\d+).*Safari/.exec(u))) navigateur = `Safari${appareil === 'Ordinateur' ? '' : ' Mobile'} ${m[1]}`
  else if (/Safari/.test(u)) navigateur = 'Safari'
  return { appareil, os, navigateur }
}

/** Comme l'affiche le CRM : « ma••••com ». */
export function masquerEmail(s: string): string {
  return s ? s.replace(/^(.{2}).*(.{3})$/, '$1••••$2') : ''
}

const partiesParis = (ms: number) => {
  const p = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(new Date(ms))
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? ''
  return { date: `${v('year')}-${v('month')}-${v('day')}`, heure: `${v('hour') === '24' ? '00' : v('hour')}:${v('minute')}:${v('second')}` }
}

/** 'AAAA-MM-JJ' à l'heure de Paris. */
export const jourParis = (ms: number): string => partiesParis(ms).date
/** 'HH:MM:SS' à l'heure de Paris. */
export const heureParis = (ms: number): string => partiesParis(ms).heure
/** « 4 novembre 2026 à 14:05 » (certificats). */
export function dateLisible(ms: number): string {
  const d = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ms))
  return `${d} à ${heureParis(ms).slice(0, 5)}`
}
