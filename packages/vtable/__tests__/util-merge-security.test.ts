import { ingoreNoneValueMerge, merge } from '../src/tools/util';

describe('vtable util merge prototype pollution guard', () => {
  afterEach(() => {
    delete (Object.prototype as any).polluted;
    delete (Object.prototype as any).enableHtmlAttribute;
  });

  it('merge ignores __proto__, constructor, and prototype keys', () => {
    const payload = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"enableHtmlAttribute":true}},"nested":{"a":1}}'
    );

    const result = merge({}, payload);

    expect(result.nested).toEqual({ a: 1 });
    expect(({} as any).polluted).toBeUndefined();
    expect(({} as any).enableHtmlAttribute).toBeUndefined();
  });

  it('ingoreNoneValueMerge ignores __proto__, constructor, and prototype keys', () => {
    const payload = JSON.parse(
      '{"__proto__":{"polluted":true},' +
        '"constructor":{"prototype":{"enableHtmlAttribute":true}},"nested":{"b":2,"c":null}}'
    );

    const result = ingoreNoneValueMerge({ nested: { c: 3 } }, payload);

    expect(result.nested).toEqual({ b: 2, c: 3 });
    expect(({} as any).polluted).toBeUndefined();
    expect(({} as any).enableHtmlAttribute).toBeUndefined();
  });
});
