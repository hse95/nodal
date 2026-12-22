import { describe, expect, it } from 'vitest';
import { installSteps } from '../src/ui/phone/steps';

const safari = (v: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Mobile/15E148 Safari/604.1`;
describe('steps for putting Nodal on the Home Screen', () => {
  it('follow the menus of the iOS version in use', () => {
    expect(installSteps(safari('27.0')).steps[0]).toContain('three lines');
    expect(installSteps(safari('27.0')).steps).toContain('Tap View More');
    expect(installSteps(safari('26.2')).steps[0]).toContain('•••');
    expect(installSteps(safari('18.6')).steps[0]).toContain('Share button');
    for (const v of ['18.6', '26.2', '27.0']) expect(installSteps(safari(v)).steps.at(-1)).toContain('tap Add');
  });
  it('know the other browsers of iPhones, and pages opened inside another app', () => {
    const chrome = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1';
    expect(installSteps(chrome).where).toBe('In Chrome');
    const linkedIn = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.30';
    expect(installSteps(linkedIn).steps[0]).toContain('Open in Safari');
    expect(installSteps('Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36').steps[1]).toContain('Install app');
  });
});
