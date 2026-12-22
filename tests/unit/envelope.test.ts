import { FinaticError } from '../../src/utils/error-handling';
import { pageMeta, resultWarnings, unwrapEnvelope } from '../../src/utils/envelope';

describe('unwrapEnvelope', () => {
  it('returns success.data with meta and warnings reachable but not enumerable', () => {
    const rows = unwrapEnvelope(
      { success: { data: [1], meta: { has_more: false } }, warning: [{ code: 'STALE' }] },
      200
    ) as number[];
    expect(rows).toEqual([1]);
    expect(pageMeta(rows)).toEqual({ has_more: false });
    expect(resultWarnings(rows)).toEqual([{ code: 'STALE' }]);
    expect(Object.keys(rows)).toEqual(['0']);
    expect(resultWarnings([1])).toEqual([]);
    expect(resultWarnings(null)).toEqual([]);
  });

  it('throws on an error envelope and reports the status received (200 for a 2xx envelope)', () => {
    const run = () => unwrapEnvelope({ error: { code: 'X', message: 'm' }, trace_id: 't' }, 200);
    expect(run).toThrow(FinaticError);
    expect(run).toThrow(expect.objectContaining({ status: 200 }));
  });

  it('throws when the envelope carries neither success nor error', () => {
    const run = () => unwrapEnvelope({ success: null, trace_id: 't' }, 200);
    expect(run).toThrow(FinaticError);
    expect(run).toThrow(expect.objectContaining({ status: 200 }));
  });

  it('returns a body that is not an envelope unchanged', () => {
    expect(unwrapEnvelope('plain', 200)).toBe('plain');
  });
});
