// @ts-nocheck
import { PivotTable, TYPES } from '../src';
import { createDiv } from './dom';

global.__VERSION__ = 'none';

const sampleRecords = [
  {
    'Order Year': '2014',
    Region: 'East',
    Segment: 'Consumer',
    'Ship Mode': 'First Class',
    Category: 'Furniture',
    'Sub-Category': 'Bookcases',
    Sales: 100,
    Profit: 20
  },
  {
    'Order Year': '2014',
    Region: 'East',
    Segment: 'Consumer',
    'Ship Mode': 'Second Class',
    Category: 'Furniture',
    'Sub-Category': 'Chairs',
    Sales: 200,
    Profit: 40
  },
  {
    'Order Year': '2014',
    Region: 'West',
    Segment: 'Corporate',
    'Ship Mode': 'Standard Class',
    Category: 'Office Supplies',
    'Sub-Category': 'Paper',
    Sales: 300,
    Profit: 60
  },
  {
    'Order Year': '2015',
    Region: 'East',
    Segment: 'Consumer',
    'Ship Mode': 'First Class',
    Category: 'Technology',
    'Sub-Category': 'Phones',
    Sales: 400,
    Profit: 80
  }
];

function createPivotTable(option: Record<string, unknown>) {
  const container = createDiv();
  container.style.position = 'relative';
  container.style.width = '1000px';
  container.style.height = '600px';
  return new PivotTable(container, option);
}

function getRowValues(table: PivotTable, row: number) {
  const values = [];
  for (let col = 0; col < table.colCount; col++) {
    values.push(table.getCellValue(col, row));
  }
  return values;
}

describe('PivotTable totals without explicit subTotalsDimensions (issue #5349)', () => {
  const gridTreeBaseOption = {
    rows: ['Order Year', 'Region', 'Segment', 'Ship Mode'],
    columns: ['Category', 'Sub-Category'],
    indicators: ['Sales', 'Profit'],
    enableDataAnalysis: true,
    indicatorTitle: 'Indicators',
    rowHierarchyType: 'grid-tree',
    columnHierarchyType: 'grid-tree',
    corner: { titleOnDimension: 'column' },
    records: sampleRecords,
    widthMode: 'autoWidth'
  };

  test('renders non-total cells in grid-tree mode when column subTotalsDimensions is omitted', () => {
    const table = createPivotTable({
      ...gridTreeBaseOption,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: ['Order Year', 'Region', 'Segment'],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(table.rowCount).toBe(6);
      expect(table.colCount).toBe(9);
      expect(getRowValues(table, 3)).toEqual(['2014', 300, 60, 300, 60, '', '', 600, 120]);
      expect(getRowValues(table, 4)).toEqual(['2015', '', '', '', '', 400, 80, 400, 80]);
      expect(getRowValues(table, 5)).toEqual(['Total', 300, 60, 300, 60, 400, 80, 1000, 200]);

      const furnitureNode = table.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs', 'SubTotal']);

      // Expand collapsed column node Furniture (col=1, row=0) and verify leaf + subtotal columns
      table.toggleHierarchyState(1, 0);
      expect(table.colCount).toBe(13);
      expect(getRowValues(table, 1).slice(1, 7)).toEqual([
        'Bookcases',
        'Bookcases',
        'Chairs',
        'Chairs',
        'SubTotal',
        'SubTotal'
      ]);
      expect(getRowValues(table, 3).slice(1, 7)).toEqual([100, 20, 200, 40, 300, 60]);
    } finally {
      table.release();
    }
  });

  test('suppresses subtotals for explicit empty subTotalsDimensions unless showSubTotalsOnTreeNode is set', () => {
    const gridTable = createPivotTable({
      ...gridTreeBaseOption,
      rowHierarchyType: 'grid',
      columnHierarchyType: 'grid',
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: [],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: [],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = gridTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs']);
      expect(
        gridTable.dataset.getAggregator(['2014', 'SubTotal'], ['Furniture', 'SubTotal'], 'Sales').value()
      ).toBeNull();
      expect(gridTable.dataset.getAggregator(['Total'], ['Total'], 'Sales').value()).toBe(1000);
    } finally {
      gridTable.release();
    }

    const gridTreeEmptyArrayTable = createPivotTable({
      ...gridTreeBaseOption,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: ['Order Year', 'Region', 'Segment'],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: [],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = gridTreeEmptyArrayTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs']);
      expect(getRowValues(gridTreeEmptyArrayTable, 3)).toEqual(['2014', '', '', '', '', '', '', 600, 120]);
    } finally {
      gridTreeEmptyArrayTable.release();
    }

    const treeNodeFallbackTable = createPivotTable({
      ...gridTreeBaseOption,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: [],
            showSubTotalsOnTreeNode: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: [],
            showSubTotalsOnTreeNode: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = treeNodeFallbackTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs']);
      expect(getRowValues(treeNodeFallbackTable, 3)).toEqual(['2014', 300, 60, 300, 60, '', '', 600, 120]);
    } finally {
      treeNodeFallbackTable.release();
    }
  });

  test('works symmetrically when row subTotalsDimensions is omitted in grid-tree, tree, and grid modes', () => {
    const gridTreeTable = createPivotTable({
      ...gridTreeBaseOption,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: ['Category'],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(getRowValues(gridTreeTable, 3)).toEqual(['2014', 300, 60, 300, 60, '', '', 600, 120]);
      expect(getRowValues(gridTreeTable, 4)).toEqual(['2015', '', '', '', '', 400, 80, 400, 80]);
      expect(getRowValues(gridTreeTable, 5)).toEqual(['Total', 300, 60, 300, 60, 400, 80, 1000, 200]);
    } finally {
      gridTreeTable.release();
    }

    const treeTable = createPivotTable({
      ...gridTreeBaseOption,
      rowHierarchyType: 'tree',
      columnHierarchyType: 'grid-tree',
      corner: { titleOnDimension: 'row' },
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(treeTable.columnHeaderLevelCount).toBe(2);
      expect(getRowValues(treeTable, 2)).toEqual(['2014', 300, 60, 300, 60, '', '', 600, 120]);
      expect(getRowValues(treeTable, 3)).toEqual(['2015', '', '', '', '', 400, 80, 400, 80]);
      expect(getRowValues(treeTable, 4)).toEqual(['Total', 300, 60, 300, 60, 400, 80, 1000, 200]);
    } finally {
      treeTable.release();
    }

    const gridTable = createPivotTable({
      ...gridTreeBaseOption,
      rowHierarchyType: 'grid',
      columnHierarchyType: 'grid',
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = gridTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs', 'SubTotal']);
      expect(gridTable.dataset.getAggregator(['2014', 'SubTotal'], ['Furniture', 'SubTotal'], 'Sales').value()).toBe(
        300
      );
      expect(gridTable.dataset.getAggregator(['Total'], ['Total'], 'Sales').value()).toBe(1000);
    } finally {
      gridTable.release();
    }
  });

  test('does not add subtotals when showSubTotals is false or omitted without subTotalsDimensions', () => {
    const disabledSubTotalTable = createPivotTable({
      ...gridTreeBaseOption,
      rowHierarchyType: 'grid',
      columnHierarchyType: 'grid',
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: false,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: false,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = disabledSubTotalTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs']);
      expect(
        disabledSubTotalTable.dataset
          .getAggregator(['2014', 'East', 'Consumer', 'First Class'], ['Furniture', 'Bookcases'], 'Sales')
          .value()
      ).toBe(100);
      expect(disabledSubTotalTable.dataset.getAggregator(['Total'], ['Total'], 'Sales').value()).toBe(1000);
    } finally {
      disabledSubTotalTable.release();
    }

    // Grand-total-only config where showSubTotals is undefined and subTotalsDimensions is undefined
    const grandTotalOnlyTable = createPivotTable({
      ...gridTreeBaseOption,
      rowHierarchyType: 'grid',
      columnHierarchyType: 'grid',
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            grandTotalLabel: 'Total'
          },
          column: {
            showGrandTotals: true,
            grandTotalLabel: 'Total'
          }
        }
      }
    });

    try {
      const furnitureNode = grandTotalOnlyTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs']);
      expect(grandTotalOnlyTable.dataset.getAggregator(['Total'], ['Total'], 'Sales').value()).toBe(1000);
    } finally {
      grandTotalOnlyTable.release();
    }

    // In grid-tree mode with showSubTotals: false and showSubTotalsOnTreeNode unset, collapsed node has no subtotal
    const disabledGridTreeTable = createPivotTable({
      ...gridTreeBaseOption,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            subTotalsDimensions: ['Order Year', 'Region', 'Segment'],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: false,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(getRowValues(disabledGridTreeTable, 3)).toEqual(['2014', '', '', '', '', '', '', 600, 120]);
    } finally {
      disabledGridTreeTable.release();
    }
  });

  test('supports showSubTotalsOnTreeNode with showSubTotals true and false in grid-tree mode', () => {
    const treeNodeOnlyTable = createPivotTable({
      ...gridTreeBaseOption,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: false,
            showSubTotalsOnTreeNode: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: false,
            showSubTotalsOnTreeNode: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = treeNodeOnlyTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs']);
      expect(getRowValues(treeNodeOnlyTable, 3)).toEqual(['2014', 300, 60, 300, 60, '', '', 600, 120]);
    } finally {
      treeNodeOnlyTable.release();
    }

    const bothEnabledTable = createPivotTable({
      ...gridTreeBaseOption,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            showSubTotalsOnTreeNode: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            showSubTotalsOnTreeNode: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = bothEnabledTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs', 'SubTotal']);
      expect(getRowValues(bothEnabledTable, 3)).toEqual(['2014', 300, 60, 300, 60, '', '', 600, 120]);
    } finally {
      bothEnabledTable.release();
    }
  });

  test('handles single-level and three-level columns with placement options and indicatorsAsCol=false', () => {
    // 1-level columns: should not create invalid leaf subtotals
    const singleLevelTable = createPivotTable({
      rows: ['Order Year'],
      columns: ['Category'],
      indicators: ['Sales'],
      enableDataAnalysis: true,
      rowHierarchyType: 'grid-tree',
      columnHierarchyType: 'grid-tree',
      records: sampleRecords,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      const furnitureNode = singleLevelTable.dataset.colHeaderTree.find(node => node.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.indicatorKey)).toEqual(['Sales']);
      expect(singleLevelTable.dataset.getAggregator(['2014'], ['Furniture'], 'Sales').value()).toBe(300);
      expect(singleLevelTable.dataset.getAggregator(['Total'], ['Total'], 'Sales').value()).toBe(1000);
    } finally {
      singleLevelTable.release();
    }

    // 3-level columns + placement flags (onLeft / onTop) + indicatorsAsCol=false
    const threeLevelTable = createPivotTable({
      rows: ['Order Year', 'Region'],
      columns: ['Segment', 'Category', 'Sub-Category'],
      indicators: ['Sales'],
      indicatorsAsCol: false,
      enableDataAnalysis: true,
      rowHierarchyType: 'grid-tree',
      columnHierarchyType: 'grid-tree',
      columnExpandLevel: 2,
      rowExpandLevel: 1,
      records: sampleRecords,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            showGrandTotalsOnTop: true,
            showSubTotalsOnTop: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            showGrandTotalsOnLeft: true,
            showSubTotalsOnLeft: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(threeLevelTable.dataset.colHeaderTree[0].value).toBe('Total');
      const consumerNode = threeLevelTable.dataset.colHeaderTree.find(node => node.value === 'Consumer');
      expect(consumerNode.children[0].value).toBe('SubTotal');
      const furnitureNode = consumerNode.children.find(node => node.value === 'Furniture');
      expect(furnitureNode.children[0].value).toBe('SubTotal');

      // Row 0..2 are column headers; row 3 is Total (showGrandTotalsOnTop), row 4 is 2014 (collapsed)
      expect(threeLevelTable.getCellValue(0, 3)).toBe('Total');
      expect(threeLevelTable.getCellValue(2, 3)).toBe(1000); // Total column (showGrandTotalsOnLeft)
      expect(threeLevelTable.getCellValue(0, 4)).toBe('2014');
      expect(threeLevelTable.getCellValue(2, 4)).toBe(600);
      // Collapsed Consumer -> Furniture column has subtotal 300
      expect(
        threeLevelTable.dataset
          .getAggregator(['2014', 'Sales'], ['Consumer', 'Furniture'], 'Sales', true, { position: 'row', index: 1 })
          .value()
      ).toBe(300);
    } finally {
      threeLevelTable.release();
    }
  });

  test('recalculates defaulted subtotals when editing a cell with updateAggregationOnEditCell', () => {
    const table = createPivotTable({
      rows: ['Order Year', 'Region'],
      columns: ['Category', 'Sub-Category'],
      indicators: ['Sales'],
      enableDataAnalysis: true,
      rowHierarchyType: 'grid',
      columnHierarchyType: 'grid',
      records: [
        { 'Order Year': '2014', Region: 'East', Category: 'Furniture', 'Sub-Category': 'Bookcases', Sales: 100 },
        { 'Order Year': '2014', Region: 'East', Category: 'Furniture', 'Sub-Category': 'Chairs', Sales: 200 }
      ],
      dataConfig: {
        updateAggregationOnEditCell: true,
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          },
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      // Find Bookcases cell for 2014 / East
      let targetCell: { col: number; row: number } | undefined;
      for (let col = 0; col < table.colCount; col++) {
        for (let row = 0; row < table.rowCount; row++) {
          if (table.isHeader(col, row)) {
            continue;
          }
          const paths = table.getCellHeaderPaths(col, row);
          const rowVals = paths.rowHeaderPaths.filter(p => p.dimensionKey).map(p => p.value);
          const colVals = paths.colHeaderPaths.filter(p => p.dimensionKey).map(p => p.value);
          if (rowVals.join('|') === '2014|East' && colVals.join('|') === 'Furniture|Bookcases') {
            targetCell = { col, row };
          }
        }
      }
      expect(targetCell).toBeDefined();
      if (targetCell) {
        table.changeCellValue(targetCell.col, targetCell.row, 150);
      }

      expect(table.dataset.getAggregator(['2014', 'East'], ['Furniture', 'SubTotal'], 'Sales').value()).toBe(350);
      expect(table.dataset.getAggregator(['2014', 'SubTotal'], ['Furniture', 'SubTotal'], 'Sales').value()).toBe(350);
      expect(table.dataset.getAggregator(['Total'], ['Total'], 'Sales').value()).toBe(350);
    } finally {
      table.release();
    }
  });

  test('strips indicator placeholder for custom columnTree and rowTree in grid-tree mode', () => {
    const customColumnTree = [
      {
        dimensionKey: 'Category',
        value: 'Furniture',
        children: [
          { dimensionKey: 'Sub-Category', value: 'Bookcases' },
          { dimensionKey: 'Sub-Category', value: 'Chairs' }
        ]
      },
      {
        dimensionKey: 'Category',
        value: 'Total',
        levelSpan: 2,
        role: 'grand-total'
      }
    ];
    const records = [
      { 'Order Year': '2014', Category: 'Furniture', 'Sub-Category': 'Bookcases', Sales: 100 },
      { 'Order Year': '2014', Category: 'Furniture', 'Sub-Category': 'Chairs', Sales: 200 }
    ];

    // 1. AggregationType.NONE leaf reads must not append SubTotal onto leaf keys
    const noneAggTable = createPivotTable({
      rows: ['Order Year'],
      columns: ['Category', 'Sub-Category'],
      columnTree: customColumnTree,
      indicators: ['Sales'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      columnHierarchyType: 'grid-tree',
      columnExpandLevel: 2,
      records,
      dataConfig: {
        aggregationRules: [
          {
            indicatorKey: 'Sales',
            field: 'Sales',
            aggregationType: TYPES.AggregationType.NONE
          }
        ],
        totals: {
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(noneAggTable.dataset.tree['2014'][`Furniture\0Bookcases\0SubTotal`]).toBeUndefined();
      expect(
        noneAggTable.dataset
          .getAggregator(['2014'], ['Furniture', 'Bookcases', 'Sales'], 'Sales', true, { position: 'col', index: 2 })
          .value()
      ).toBe(100);
      expect(
        noneAggTable.dataset
          .getAggregator(['2014'], ['Furniture', 'Chairs', 'Sales'], 'Sales', true, { position: 'col', index: 2 })
          .value()
      ).toBe(200);
    } finally {
      noneAggTable.release();
    }

    // 2. Editing a leaf cell with custom columnTree + updateAggregationOnEditCell updates subtotals & grand totals
    const editableColTreeTable = createPivotTable({
      rows: ['Order Year'],
      columns: ['Category', 'Sub-Category'],
      columnTree: customColumnTree,
      indicators: ['Sales'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      columnHierarchyType: 'grid-tree',
      columnExpandLevel: 2,
      records: records.map(item => ({ ...item })),
      dataConfig: {
        updateAggregationOnEditCell: true,
        totals: {
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      let bookcasesCell: { col: number; row: number } | undefined;
      for (let col = 0; col < editableColTreeTable.colCount; col++) {
        for (let row = 0; row < editableColTreeTable.rowCount; row++) {
          if (editableColTreeTable.isHeader(col, row)) {
            continue;
          }
          const paths = editableColTreeTable.getCellHeaderPaths(col, row);
          const colVals = paths.colHeaderPaths.filter(p => p.dimensionKey).map(p => p.value);
          if (colVals.join('|') === 'Furniture|Bookcases') {
            bookcasesCell = { col, row };
          }
        }
      }
      expect(bookcasesCell).toBeDefined();
      expect(editableColTreeTable.dataset.tree['2014'][`Furniture\0Bookcases\0SubTotal`]).toBeUndefined();
      if (bookcasesCell) {
        editableColTreeTable.changeCellValue(bookcasesCell.col, bookcasesCell.row, 555);
      }

      expect(
        editableColTreeTable.dataset
          .getAggregator(['2014'], ['Furniture', 'Bookcases', 'Sales'], 'Sales', true, { position: 'col', index: 2 })
          .value()
      ).toBe(555);
      expect(
        editableColTreeTable.dataset
          .getAggregator(['2014'], ['Furniture', 'Sales'], 'Sales', true, { position: 'col', index: 1 })
          .value()
      ).toBe(755);
      expect(
        editableColTreeTable.dataset
          .getAggregator(['2014'], ['Total', 'Sales'], 'Sales', true, { position: 'col', index: 1 })
          .value()
      ).toBe(755);
    } finally {
      editableColTreeTable.release();
    }

    // 3. Symmetric check for custom rowTree + indicatorsAsCol=false in grid-tree mode
    const customRowTree = [
      {
        dimensionKey: 'Category',
        value: 'Furniture',
        children: [
          { dimensionKey: 'Sub-Category', value: 'Bookcases' },
          { dimensionKey: 'Sub-Category', value: 'Chairs' }
        ]
      },
      {
        dimensionKey: 'Category',
        value: 'Total',
        levelSpan: 2,
        role: 'grand-total'
      }
    ];
    const editableRowTreeTable = createPivotTable({
      rows: ['Category', 'Sub-Category'],
      columns: ['Order Year'],
      rowTree: customRowTree,
      indicators: ['Sales'],
      indicatorsAsCol: false,
      enableDataAnalysis: true,
      rowHierarchyType: 'grid-tree',
      rowExpandLevel: 2,
      records: records.map(item => ({ ...item })),
      dataConfig: {
        updateAggregationOnEditCell: true,
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(editableRowTreeTable.dataset.tree[`Furniture\0Bookcases\0SubTotal`]).toBeUndefined();
      let bookcasesCell: { col: number; row: number } | undefined;
      for (let col = 0; col < editableRowTreeTable.colCount; col++) {
        for (let row = 0; row < editableRowTreeTable.rowCount; row++) {
          if (editableRowTreeTable.isHeader(col, row)) {
            continue;
          }
          const paths = editableRowTreeTable.getCellHeaderPaths(col, row);
          const rowVals = paths.rowHeaderPaths.filter(p => p.dimensionKey).map(p => p.value);
          if (rowVals.join('|') === 'Furniture|Bookcases') {
            bookcasesCell = { col, row };
          }
        }
      }
      expect(bookcasesCell).toBeDefined();
      if (bookcasesCell) {
        editableRowTreeTable.changeCellValue(bookcasesCell.col, bookcasesCell.row, 555);
      }

      expect(
        editableRowTreeTable.dataset
          .getAggregator(['Furniture', 'Bookcases', 'Sales'], ['2014'], 'Sales', true, { position: 'row', index: 2 })
          .value()
      ).toBe(555);
      expect(
        editableRowTreeTable.dataset
          .getAggregator(['Furniture', 'Sales'], ['2014'], 'Sales', true, { position: 'row', index: 1 })
          .value()
      ).toBe(755);
      expect(
        editableRowTreeTable.dataset
          .getAggregator(['Total', 'Sales'], ['2014'], 'Sales', true, { position: 'row', index: 1 })
          .value()
      ).toBe(755);
    } finally {
      editableRowTreeTable.release();
    }
  });

  test('does not misclassify records with missing intermediate dimensions as custom subtotals', () => {
    const partialRowRecords = [
      { organization: '公司一', type: '银票', balance: 100 },
      { organization: '公司一', type: '商票', balance: 200 },
      { organization: '公司二', type: '银票', balance: 300 }
    ];

    // 1. showSubTotals: false + showSubTotalsOnTreeNode: true with unused intermediate row dimension
    const treeNodeOnlyTable = createPivotTable({
      rows: ['organization', 'unused', 'type'],
      columns: [],
      indicators: ['balance'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      rowHierarchyType: 'grid-tree',
      rowExpandLevel: 1,
      records: partialRowRecords,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: false,
            showSubTotalsOnTreeNode: true,
            grandTotalLabel: '合计',
            subTotalLabel: '小计'
          }
        }
      }
    });

    try {
      expect(treeNodeOnlyTable.dataset.rowKeys).toEqual([
        ['公司一', '银票'],
        ['公司一', '商票'],
        ['公司二', '银票']
      ]);
      expect(treeNodeOnlyTable.dataset.rowHeaderTree.map(n => n.value)).toEqual(['公司一', '公司二', '合计']);
      expect(treeNodeOnlyTable.dataset.getAggregator(['公司一'], [], 'balance').value()).toBe(300);
      expect(treeNodeOnlyTable.dataset.getAggregator(['公司二'], [], 'balance').value()).toBe(300);
      expect(treeNodeOnlyTable.dataset.getAggregator(['合计'], [], 'balance').value()).toBe(600);
    } finally {
      treeNodeOnlyTable.release();
    }

    // 2. showSubTotals: true (omitted subTotalsDimensions) with unused intermediate row dimension
    const defaultedSubTotalTable = createPivotTable({
      rows: ['organization', 'unused', 'type'],
      columns: [],
      indicators: ['balance'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      rowHierarchyType: 'grid-tree',
      rowExpandLevel: 1,
      records: partialRowRecords,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: '合计',
            subTotalLabel: '小计'
          }
        }
      }
    });

    try {
      expect(defaultedSubTotalTable.dataset.rowKeys).toEqual([
        ['公司一', '银票'],
        ['公司一', '商票'],
        ['公司二', '银票']
      ]);
      const org1Node = defaultedSubTotalTable.dataset.rowHeaderTree.find(n => n.value === '公司一');
      expect(org1Node.children.map(child => child.value)).toEqual(['银票', '商票', '小计']);
      expect(org1Node.children[0].children).toEqual([]);
      expect(defaultedSubTotalTable.dataset.getAggregator(['公司一'], [], 'balance').value()).toBe(300);
      expect(defaultedSubTotalTable.dataset.getAggregator(['公司一', '银票'], [], 'balance').value()).toBe(100);
      expect(defaultedSubTotalTable.dataset.getAggregator(['合计'], [], 'balance').value()).toBe(600);
    } finally {
      defaultedSubTotalTable.release();
    }

    // 3. Symmetric check for unused intermediate column dimension
    const partialColRecords = [
      { region: 'East', category: 'Furniture', sub_category: 'Bookcases', sales: 100 },
      { region: 'East', category: 'Furniture', sub_category: 'Chairs', sales: 200 }
    ];
    const defaultedColTable = createPivotTable({
      rows: ['region'],
      columns: ['category', 'unused', 'sub_category'],
      indicators: ['sales'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      columnHierarchyType: 'grid-tree',
      columnExpandLevel: 1,
      records: partialColRecords,
      dataConfig: {
        totals: {
          column: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(defaultedColTable.dataset.colKeys).toEqual([
        ['Furniture', 'Bookcases'],
        ['Furniture', 'Chairs']
      ]);
      const furnitureNode = defaultedColTable.dataset.colHeaderTree.find(n => n.value === 'Furniture');
      expect(furnitureNode.children.map(child => child.value)).toEqual(['Bookcases', 'Chairs', 'SubTotal']);
      expect(defaultedColTable.dataset.getAggregator(['East'], ['Furniture'], 'sales').value()).toBe(300);
      expect(defaultedColTable.dataset.getAggregator(['East'], ['Furniture', 'Bookcases'], 'sales').value()).toBe(100);
      expect(defaultedColTable.dataset.getAggregator(['East'], ['Total'], 'sales').value()).toBe(300);
    } finally {
      defaultedColTable.release();
    }

    // 4. Genuine custom subtotal record (no subsequent dimension present) still overrides when showSubTotals is true
    const customSubTotalRecords = [...partialRowRecords, { organization: '公司一', balance: 999 }];
    const customSubTotalTable = createPivotTable({
      rows: ['organization', 'unused', 'type'],
      columns: [],
      indicators: ['balance'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      rowHierarchyType: 'grid-tree',
      rowExpandLevel: 1,
      records: customSubTotalRecords,
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: true,
            grandTotalLabel: '合计',
            subTotalLabel: '小计'
          }
        }
      }
    });

    try {
      expect(customSubTotalTable.dataset.getAggregator(['公司一'], [], 'balance').value()).toBe(999);
      expect(customSubTotalTable.dataset.getAggregator(['公司一', '银票'], [], 'balance').value()).toBe(100);
    } finally {
      customSubTotalTable.release();
    }
  });

  test('preserves supplied row and column subtotals when only showSubTotalsOnTreeNode is enabled', () => {
    const rowRecords = [
      { group: 'A', item: 'a', amount: 1 },
      { group: 'A', amount: 999 }
    ];

    for (const rowHierarchyType of ['grid-tree', 'tree', 'grid'] as const) {
      for (const subTotalsDimensions of [['group'], undefined]) {
        const table = createPivotTable({
          rows: ['group', 'item'],
          columns: [],
          indicators: ['amount'],
          indicatorsAsCol: true,
          enableDataAnalysis: true,
          rowHierarchyType,
          rowExpandLevel: 1,
          records: rowRecords.map(item => ({ ...item })),
          dataConfig: {
            totals: {
              row: {
                showGrandTotals: false,
                showSubTotals: false,
                showSubTotalsOnTreeNode: true,
                ...(subTotalsDimensions ? { subTotalsDimensions } : {}),
                grandTotalLabel: 'Total',
                subTotalLabel: 'SubTotal'
              }
            }
          }
        });

        try {
          expect(table.dataset.rowKeys).toEqual([['A', 'a']]);
          if (rowHierarchyType === 'grid') {
            expect(table.dataset.getAggregator(['A', 'SubTotal'], [], 'amount').value()).toBe(999);
          } else {
            expect(table.dataset.getAggregator(['A'], [], 'amount').value()).toBe(999);
          }
          expect(table.dataset.getAggregator(['A', 'a'], [], 'amount').value()).toBe(1);
        } finally {
          table.release();
        }
      }
    }

    const colRecords = [
      { region: 'East', group: 'A', item: 'a', amount: 1 },
      { region: 'East', group: 'A', amount: 999 }
    ];

    for (const columnHierarchyType of ['grid-tree', 'grid'] as const) {
      for (const subTotalsDimensions of [['group'], undefined]) {
        const table = createPivotTable({
          rows: ['region'],
          columns: ['group', 'item'],
          indicators: ['amount'],
          indicatorsAsCol: true,
          enableDataAnalysis: true,
          columnHierarchyType,
          columnExpandLevel: 1,
          records: colRecords.map(item => ({ ...item })),
          dataConfig: {
            totals: {
              column: {
                showGrandTotals: false,
                showSubTotals: false,
                showSubTotalsOnTreeNode: true,
                ...(subTotalsDimensions ? { subTotalsDimensions } : {}),
                grandTotalLabel: 'Total',
                subTotalLabel: 'SubTotal'
              }
            }
          }
        });

        try {
          expect(table.dataset.colKeys).toEqual([['A', 'a']]);
          if (columnHierarchyType === 'grid') {
            expect(table.dataset.getAggregator(['East'], ['A', 'SubTotal'], 'amount').value()).toBe(999);
          } else {
            expect(table.dataset.getAggregator(['East'], ['A'], 'amount').value()).toBe(999);
          }
          expect(table.dataset.getAggregator(['East'], ['A', 'a'], 'amount').value()).toBe(1);
        } finally {
          table.release();
        }
      }
    }
  });

  test('keeps supplied subtotals out of detail grand totals when subtotals are hidden', () => {
    const rowRecords = [
      { group: 'A', item: 'a', amount: 1 },
      { group: 'A', amount: 999 }
    ];

    const hiddenRowSubTotalTable = createPivotTable({
      rows: ['group', 'item'],
      columns: [],
      indicators: ['amount'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      records: rowRecords.map(item => ({ ...item })),
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: false,
            showSubTotalsOnTreeNode: false,
            subTotalsDimensions: ['group'],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(hiddenRowSubTotalTable.dataset.rowKeys).toEqual([['A', 'a']]);
      const groupNode = hiddenRowSubTotalTable.dataset.rowHeaderTree.find(node => node.value === 'A');
      expect(groupNode.children.map(child => child.value)).toEqual(['a']);
      expect(hiddenRowSubTotalTable.dataset.getAggregator(['Total'], [], 'amount').value()).toBe(1);
      expect(hiddenRowSubTotalTable.dataset.getAggregator(['A', 'a'], [], 'amount').value()).toBe(1);
    } finally {
      hiddenRowSubTotalTable.release();
    }

    const colRecords = [
      { region: 'East', group: 'A', item: 'a', amount: 1 },
      { region: 'East', group: 'A', amount: 999 }
    ];

    const hiddenColSubTotalTable = createPivotTable({
      rows: ['region'],
      columns: ['group', 'item'],
      indicators: ['amount'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      records: colRecords.map(item => ({ ...item })),
      dataConfig: {
        totals: {
          column: {
            showGrandTotals: true,
            showSubTotals: false,
            showSubTotalsOnTreeNode: false,
            subTotalsDimensions: ['group'],
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(hiddenColSubTotalTable.dataset.colKeys).toEqual([['A', 'a']]);
      const groupNode = hiddenColSubTotalTable.dataset.colHeaderTree.find(node => node.value === 'A');
      expect(groupNode.children.map(child => child.value)).toEqual(['a']);
      expect(hiddenColSubTotalTable.dataset.getAggregator(['East'], ['Total'], 'amount').value()).toBe(1);
      expect(hiddenColSubTotalTable.dataset.getAggregator(['East'], ['A', 'a'], 'amount').value()).toBe(1);
    } finally {
      hiddenColSubTotalTable.release();
    }

    // When subTotalsDimensions is omitted while showSubTotals and showSubTotalsOnTreeNode are false,
    // ingestion set remains empty (partial record is not classified as a supplied subtotal).
    const omittedHiddenTable = createPivotTable({
      rows: ['group', 'item'],
      columns: [],
      indicators: ['amount'],
      indicatorsAsCol: true,
      enableDataAnalysis: true,
      records: rowRecords.map(item => ({ ...item })),
      dataConfig: {
        totals: {
          row: {
            showGrandTotals: true,
            showSubTotals: false,
            showSubTotalsOnTreeNode: false,
            grandTotalLabel: 'Total',
            subTotalLabel: 'SubTotal'
          }
        }
      }
    });

    try {
      expect(omittedHiddenTable.dataset.rowKeys).toEqual([['A', 'a'], ['A']]);
      expect(omittedHiddenTable.dataset.getAggregator(['Total'], [], 'amount').value()).toBe(1000);
    } finally {
      omittedHiddenTable.release();
    }
  });
});
