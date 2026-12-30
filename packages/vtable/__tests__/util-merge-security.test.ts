import { ingoreNoneValueMerge, merge } from '../src/tools/util';

describe('vtable util merge prototype pollution guard', () => {
  afterEach(() => {
    delete (Object.prototype as any).polluted;
    delete (Object.prototype as any).enableHtmlAttribute;
  });

  it('merge prevents prototype pollution while preserving own constructor and prototype fields', () => {
    const payload = JSON.parse(
      '{"__proto__":{"polluted":true},' +
        '"constructor":{"prototype":{"enableHtmlAttribute":true}},"nested":{"a":1,"prototype":"A"}}'
    );

    const result = merge({}, payload);

    expect(result.nested).toEqual({ a: 1, prototype: 'A' });
    expect(result.constructor).toEqual({ prototype: { enableHtmlAttribute: true } });
    expect(({} as any).polluted).toBeUndefined();
    expect(({} as any).enableHtmlAttribute).toBeUndefined();
  });

  it('ingoreNoneValueMerge prevents prototype pollution while preserving own constructor and prototype fields', () => {
    const payload = JSON.parse(
      '{"__proto__":{"polluted":true},' +
        '"constructor":{"prototype":{"enableHtmlAttribute":true}},"nested":{"b":2,"c":null,"prototype":"B"}}'
    );

    const result = ingoreNoneValueMerge({ nested: { c: 3 } }, payload);

    expect(result.nested).toEqual({ b: 2, c: 3, prototype: 'B' });
    expect(result.constructor).toEqual({ prototype: { enableHtmlAttribute: true } });
    expect(({} as any).polluted).toBeUndefined();
    expect(({} as any).enableHtmlAttribute).toBeUndefined();
  });
});
