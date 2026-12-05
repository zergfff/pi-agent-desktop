export default function DocumentPreview({ paragraphs = [], text = '' }) {
  const lines = paragraphs.length ? paragraphs : String(text || '').split(/\n{2,}/).filter(Boolean);
  if (!lines.length) return <div className="sheet-empty">文档没有可提取的文本。</div>;
  return (
    <div className="document-preview">
      {lines.map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}
