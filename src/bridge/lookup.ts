/** Looks a bridge up in the public record. The page and the component Find Bridge both use it, so a bridge is read in one way only. */
import { bridgeName, readPlace, readRecord, readWords, recordQuery, wordsWhere, type BridgeRecord } from './record';

const get = async (url: string): Promise<BridgeRecord[]> => { const res = await fetch(url); if (!res.ok) throw new Error(`The service answered ${res.status}.`); const j = await res.json(); if (j.error) throw new Error(j.error.message ?? 'The service refused the question.'); return (j.features ?? []).map((f: any) => readRecord(f.attributes)); };
/** Meters between a bridge and a point. */
export const metersTo = (r: BridgeRecord, p: { lat: number; lon: number }): number => 111_195 * Math.hypot(r.lat - p.lat, (r.lon - p.lon) * Math.cos(p.lat * Math.PI / 180));
const bare = (id: string) => id.toUpperCase().replace(/^0+/, '');
export const HOW = 'Give the names of the river or the road and the state, coordinates, a map link, or the number of a bridge.';
/** All bridges that fit the text, always in the same order: by distance from a point, otherwise by number. */
export async function findBridges(text: string, radius = 3000): Promise<BridgeRecord[]> {
  const p = readPlace(text), w = p ? null : readWords(text); if (!p && !w) throw new Error(HOW);
  if (p && 'lat' in p) return (await get(recordQuery({ ...p, radius }))).map(r => ({ r, d: metersTo(r, p) })).sort((a, b) => a.d - b.d || (a.r.id < b.r.id ? -1 : 1)).map(x => x.r);
  if (p && 'id' in p) { const list = await get(recordQuery({ where: `${p.state ? `STATE_CODE_001='${p.state}' AND ` : ''}STRUCTURE_NUMBER_008 LIKE '%${p.id.toUpperCase().replace(/'/g, '')}'` })), exact = list.filter(r => bare(r.id) === bare(p.id)); return exact.length ? exact : list; }
  return get(recordQuery({ where: wordsWhere(w!) }));
}
export const line = (r: BridgeRecord): string => `${bridgeName(r)}, ${r.carries || 'road not named'}, ${r.lat}, ${r.lon}`;
/** The one bridge the text stands for: the only match, or the nearest within 300 m of a point. Otherwise an error that names the choices. */
export async function findOne(text: string): Promise<{ record: BridgeRecord; near: BridgeRecord[] }> {
  let list: BridgeRecord[]; const p = readPlace(text); try { list = await findBridges(text, 300); } catch (e) { if ((e as Error).message === HOW) throw e; throw new Error(`The public record could not be reached: ${(e as Error).message} Try again, or use Bridge Record.`); }
  if (!list.length) throw new Error(`No bridge found${p && 'lat' in p ? ' within 300 m' : ''}. The record holds US bridges longer than 20 ft. ${HOW} For any other bridge use Bridge Record.`);
  if (p && 'lat' in p) return { record: list[0], near: list.slice(1).filter(r => metersTo(r, p) < metersTo(list[0], p) + 60) };
  if (list.length > 1) throw new Error(`${list.length >= 1000 ? 'Too many' : list.length} bridges fit. Give the coordinates of one: ${list.slice(0, 8).map(line).join('; ')}${list.length > 8 ? '; …' : ''}`);
  return { record: list[0], near: [] };
}
