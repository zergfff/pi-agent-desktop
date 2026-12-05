import { Search } from 'lucide-react';

export default function PageShell({
  title,
  subtitle,
  actions,
  tabs,
  tab,
  onTab,
  search,
  onSearch,
  searchPlaceholder = '搜索…',
  children,
}) {
  return (
    <section className="page-view">
      <header className="page-head">
        <div className="page-heading">
          <h1>{title}</h1>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        <div className="page-actions">{actions}</div>
      </header>
      {tabs?.length ? (
        <div className="page-tabs">
          {tabs.map((item) => (
            <button
              key={item.id}
              className={`page-tab ${item.id === tab ? 'active' : ''}`}
              onClick={() => onTab?.(item.id)}
            >
              {item.label}
              {item.count != null ? <span className="page-tab-count">{item.count}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {onSearch ? (
        <div className="page-toolbar">
          <div className="page-search">
            <Search size={13} />
            <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder={searchPlaceholder} spellCheck={false} />
          </div>
        </div>
      ) : null}
      <div className="page-body">{children}</div>
    </section>
  );
}
