import { describe, expect, it } from 'vitest';
import { COUNTER, referringSite, skipReason } from '../src/ui/visits';

const live = { prod: true, hostname: 'hse95.github.io', webdriver: false, doNotTrack: [null, undefined, undefined], gpc: undefined };
describe('visit counter', () => {
  it('counts only on the live site, in a production build, in a browser that does not opt out', () => {
    expect(skipReason(live)).toBeNull();
    expect(skipReason({ ...live, prod: false })).toBe('development build');
    expect(skipReason({ ...live, hostname: 'localhost' })).toBe('not the live site');
    expect(skipReason({ ...live, hostname: '127.0.0.1' })).toBe('not the live site');
    expect(skipReason({ ...live, hostname: 'someone.github.io' })).toBe('not the live site');
    expect(skipReason({ ...live, webdriver: true })).toBe('automated browser');
    expect(skipReason({ ...live, doNotTrack: ['1', undefined, undefined] })).toBe('Do Not Track');
    expect(skipReason({ ...live, doNotTrack: [null, '1', undefined] })).toBe('Do Not Track');
    expect(skipReason({ ...live, doNotTrack: ['0', undefined, undefined] })).toBeNull();
    expect(skipReason({ ...live, gpc: true })).toBe('Global Privacy Control');
  });
  it('reports only the origin of the referring site', () => {
    expect(referringSite('https://www.linkedin.com/feed/update/urn:li:activity:1?utm=x#c')).toBe('https://www.linkedin.com');
    expect(referringSite('')).toBe('');
    expect(referringSite('not a url')).toBe('');
  });
  it('uses the pinned script with its integrity hash and the agreed endpoint', () => {
    expect(COUNTER.endpoint).toBe('https://hse95-nodal.goatcounter.com/count');
    expect(COUNTER.script).toBe('https://gc.zgo.at/count.v5.js');
    expect(COUNTER.integrity).toMatch(/^sha384-/);
  });
});
