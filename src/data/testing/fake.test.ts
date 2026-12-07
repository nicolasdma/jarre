import { describe, expect, it } from 'vitest';
import { fakeData, fakeProfile } from './fake';

describe('fakeData', () => {
  it('account works on an in-memory profile', async () => {
    const data = fakeData({}, fakeProfile({ language: 'en' }));
    expect(await data.account.language()).toBe('en');
    await data.account.setLanguage('es');
    expect((await data.account.profile()).language).toBe('es');
  });

  it('runs what the test stubbed and names what it did not', async () => {
    const data = fakeData({ account: { language: async () => 'en' } });
    expect(await data.account.language()).toBe('en');
    const review = data.review as unknown as { due: () => unknown };
    expect(() => review.due()).toThrow('fakeData: review.due was called but not stubbed');
  });

  it('can be awaited and passed around like any object', async () => {
    const data = fakeData();
    expect(await Promise.resolve(data.review)).toBe(data.review);
  });
});
