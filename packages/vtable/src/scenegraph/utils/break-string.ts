import { isString } from '@visactor/vutils';
import { convertInternal } from '../../tools/util';
import type { BaseTableAPI } from '../../ts-types/base-table';

export function breakString(textStr: unknown, table: BaseTableAPI) {
  let moreThanMaxCharacters = false;
  if (isString(textStr) && textStr.length > (table.options.maxCharactersNumber || 200)) {
    textStr = textStr.slice(0, table.options.maxCharactersNumber || 200);
    textStr += '\u2026';
    moreThanMaxCharacters = true;
  }
  let text;
  if (!table.internalProps.enableLineBreak && !table.options.customConfig?.multilinesForXTable) {
    text = [convertInternal(textStr)];
  } else {
    text = convertInternal(textStr).replace(/\r?\n/g, '\n').replace(/\r/g, '\n').split('\n') || [];
  }

  // clear empty string in array end
  while (text.length && text.length > 1 && !text[text.length - 1]) {
    text.pop();
  }

  if (table.options.customConfig?.multilinesForXTable && !table.internalProps.autoWrapText) {
    // clear empty string in array start;
    // align width xtable display
    while (text.length && text.length > 1 && !text[0]) {
      text.shift();
    }
  }

  return {
    text,
    moreThanMaxCharacters
  };
}

/** 为高亮保留显示字符到原文 UTF-16 的映射；插入的省略号没有原文区间。 */
export function breakStringWithSourceMap(value: unknown, table: BaseTableAPI) {
  const rawText = convertInternal(value);
  const result = breakString(value, table);
  const limit = table.options.maxCharactersNumber || 200;
  // 原生布局只截断字符串；数值等输入转换后仍可能完整显示，映射必须遵循同一次裁剪结果。
  const source = result.moreThanMaxCharacters ? rawText.slice(0, limit) : rawText;
  const starts: number[] = [];
  const ends: number[] = [];
  let transformed = '';
  const split = table.internalProps.enableLineBreak || table.options.customConfig?.multilinesForXTable;
  for (let index = 0; index < source.length; index++) {
    const start = index;
    let character = source[index];
    if (split && character === '\r') {
      if (source[index + 1] === '\n') {
        index++;
      }
      character = '\n';
    }
    transformed += character;
    starts.push(start);
    ends.push(index + 1);
  }
  if (result.moreThanMaxCharacters) {
    transformed += '\u2026';
    starts.push(-1);
    ends.push(-1);
  }
  const displayText = result.text.join('\n');
  const leading = transformed.indexOf(displayText);
  const offset = leading < 0 ? 0 : leading;
  return {
    ...result,
    rawText,
    displayText,
    starts: starts.slice(offset, offset + displayText.length),
    ends: ends.slice(offset, offset + displayText.length)
  };
}
