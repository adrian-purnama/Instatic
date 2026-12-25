/** Rupiah, days and times, by hand: the plugin sandbox has no `Intl`. */
import { DAY, dayOf } from './rules'
import type { Language } from './texts'

/** Rp1.250.000 */
export function rupiah(amount: number): string {
  return `${amount < 0 ? '-' : ''}Rp${String(Math.abs(Math.round(amount))).replace(/\B(?=(\d{3})+$)/g, '.')}`
}

const MONTHS: Record<Language, string[]> = {
  id: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
}
const two = (value: number) => String(value).padStart(2, '0')

/** 19:30 */
export const clock = (minutes: number) => `${two(Math.floor((((minutes % DAY) + DAY) % DAY) / 60))}:${two(((minutes % 60) + 60) % 60)}`
export const clockAt = (minute: number, zone: number) => clock(minute + zone * 60)
export function longDay(day: string, language: Language): string {
  const [year, month, date] = day.split('-').map(Number)
  return `${date} ${MONTHS[language][month! - 1]} ${year}`
}
/** "25 December 2026, 19:00 - 21:00", or with both days when it ends on another one. */
export function period(start: number, end: number, zone: number, language: Language): string {
  const [from, to] = [dayOf(start, zone), dayOf(end, zone)]
  // Until after midnight is still the same evening.
  if (from === to || end - start < 12 * 60) return `${longDay(from, language)}, ${clockAt(start, zone)} - ${clockAt(end, zone)}`
  return `${longDay(from, language)}, ${clockAt(start, zone)} - ${longDay(to, language)}, ${clockAt(end, zone)}`
}
/** "1 jam 30 menit" */
export function duration(minutes: number, language: Language): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  const words = language === 'id' ? ['jam', 'jam', 'menit'] : ['hour', 'hours', 'min']
  return [hours > 0 && `${hours} ${words[hours === 1 ? 0 : 1]}`, rest > 0 && `${rest} ${words[2]}`].filter(Boolean).join(' ') || `0 ${words[2]}`
}
/** What a timer shows: 14:32, or 1:02:10 from an hour up. */
export function timer(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${two(minutes)}:${two(seconds % 60)}`
}
