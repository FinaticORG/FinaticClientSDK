
import { appendStageToURL } from '../../src/utils/url-utils';

describe('appendStageToURL', () => {
  it('omits stage when no stages are provided', () => {
    expect(appendStageToURL('https://portal.example.com/?token=abc')).toBe(
      'https://portal.example.com/?token=abc'
    );
  });

  it('appends a single stage filter', () => {
    expect(appendStageToURL('https://portal.example.com/?token=abc', ['production'])).toBe(
      'https://portal.example.com/?token=abc&stage=production'
    );
  });

  it('keeps all three stages as asked', () => {
    expect(
      appendStageToURL('https://portal.example.com/?token=abc', ['production', 'beta', 'alpha'])
    ).toBe('https://portal.example.com/?token=abc&stage=production%2Cbeta%2Calpha');
  });
});
