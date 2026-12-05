import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Table2 } from 'lucide-react';

function columnName(index) {
  let value = index + 1;
  let label = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

const ROW_PAGE = 250;

export default function SheetPreview({ sheets = [], fileName = '' }) {
  const [active, setActive] = useState(0);
  const [visibleRows, setVisibleRows] = useState(ROW_PAGE);
  const current = sheets[active] || sheets[0];

  useEffect(() => {
    setActive(0);
    setVisibleRows(ROW_PAGE);
  }, [sheets]);

  const rows = current?.rows || [];
  const shown = rows.slice(0, visibleRows);
  const width = useMemo(
    () => Math.max(current?.colCount || 0, ...rows.map((row) => row.length), 0),
    [rows, current?.colCount],
  );
  const columns = Math.min(width, 60);

  if (!sheets.length) {
    return <div className="sheet-empty">这个工作簿没有可预览的工作表。</div>;
  }

  return (
    <div className="sheet-preview">
      {sheets.length > 1 ? (
        <div className="sheet-tabs">
          {sheets.map((sheet, index) => (
            <button
              key={`${sheet.name}-${index}`}
              className={`sheet-tab ${index === active ? 'active' : ''}`}
              onClick={() => {
                setActive(index);
                setVisibleRows(ROW_PAGE);
              }}
              title={sheet.name}
            >
              <Table2 size={12} />
              {sheet.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="sheet-info">
        <span className="sheet-title"><Table2 size={12} /> {current.name || fileName || '表格'}</span>
        <span>{current.rowCount ?? rows.length} 行 × {current.colCount ?? width} 列</span>
        {current.truncated ? <span className="sheet-warning">预览仅显示前 800 行 / 60 列</span> : null}
        {!current.truncated && rows.length > visibleRows ? (
          <button className="sheet-more" onClick={() => setVisibleRows((value) => value + ROW_PAGE)}>
            显示更多 <ChevronDown size={12} />
          </button>
        ) : null}
      </div>
      <div className="sheet-scroll">
        <table className="sheet-table">
          <thead>
            <tr>
              <th className="sheet-corner" />
              {Array.from({ length: columns }, (_, index) => (
                <th key={index} className="sheet-col-head">{columnName(index)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <th className="sheet-row-head">{rowIndex + 1}</th>
                {Array.from({ length: columns }, (_, colIndex) => {
                  const value = row[colIndex] ?? '';
                  return (
                    <td key={colIndex} title={value}>
                      {value}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length ? <div className="sheet-empty">工作表为空。</div> : null}
    </div>
  );
}
