// @ts-nocheck
import { VTableSheet } from '../src/index';
import { FormulaEngine } from '../src/formula/formula-engine';
import { createDiv, removeDom } from './dom';

(global as any).__VERSION__ = 'none';

describe('formulas past column Z', () => {
  const row = Array.from({ length: 28 }, (_, col) => col + 1);

  test.each([
    ['=Z1', 26],
    ['=AA1', 27],
    ['=AB1', 28],
    ['=SUM(Z1:AB1)', 81]
  ])('%s reads the right cells', (formula, expected) => {
    const engine = new FormulaEngine();
    engine.addSheet('Sheet1', [row]);

    const result = engine.calculateFormula(formula);

    expect(result.error).toBeUndefined();
    expect(result.value).toBe(expected);
  });

  test('a saved formula in AB1 loads into AB1', () => {
    const container = createDiv();
    const sheet = new VTableSheet(container, {
      sheets: [
        {
          sheetKey: 'sheet1',
          sheetTitle: 'Sheet 1',
          data: [row],
          formulas: { AB1: '=AA1*2' },
          active: true,
          firstRowAsHeader: false
        }
      ]
    });

    try {
      const { formulaManager } = sheet;
      expect(formulaManager.getCellFormula({ sheet: 'sheet1', row: 0, col: 27 })).toBe('=AA1*2');
      expect(formulaManager.getCellValue({ sheet: 'sheet1', row: 0, col: 27 }).value).toBe(54);
      expect(formulaManager.getCellFormula({ sheet: 'sheet1', row: 0, col: 1 })).toBeUndefined();
    } finally {
      sheet.release();
      removeDom(container);
    }
  });
});
