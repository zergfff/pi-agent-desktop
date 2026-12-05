import { useEffect, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';
import { useStore } from '../store';
import { answerExtension } from '../agent';

export default function ExtensionDialog({ dialog }) {
  const [value, setValue] = useState('');
  const method = dialog?.method;
  const title = dialog?.title || '扩展请求';

  useEffect(() => {
    setValue(method === 'editor' ? dialog?.prefill || '' : '');
  }, [dialog?.id, method, dialog?.prefill]);

  useEffect(() => {
    if (!dialog?.timeout) return undefined;
    const timer = setTimeout(() => {
      useStore.getState().resolveExtensionDialog(dialog.id);
    }, dialog.timeout + 200);
    return () => clearTimeout(timer);
  }, [dialog?.id, dialog?.timeout]);

  if (!dialog) return null;

  const close = (payload) => {
    answerExtension(dialog.id, payload);
    useStore.getState().resolveExtensionDialog(dialog.id);
  };

  const submit = () => {
    if (method === 'confirm') close({ confirmed: true });
    else close({ value });
  };

  return (
    <div className="modal-mask" onMouseDown={() => close({ cancelled: true })}>
      <div className="extension-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="extension-head">
          <div className="extension-icon"><HelpCircle size={16} /></div>
          <div className="extension-title">{title}</div>
          <button className="icon-btn" onClick={() => close({ cancelled: true })}><X size={15} /></button>
        </div>
        {dialog.message ? <div className="extension-message">{dialog.message}</div> : null}

        {method === 'select' ? (
          <div className="extension-options">
            {(dialog.options || []).map((option) => (
              <button key={option} className="extension-option" onClick={() => close({ value: option })}>
                {option}
              </button>
            ))}
          </div>
        ) : null}

        {method === 'input' ? (
          <input
            className="extension-input"
            autoFocus
            value={value}
            placeholder={dialog.placeholder || ''}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
              if (e.key === 'Escape') close({ cancelled: true });
            }}
          />
        ) : null}

        {method === 'editor' ? (
          <textarea
            className="extension-editor"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        ) : null}

        {method !== 'select' ? (
          <div className="extension-actions">
            <button className="btn ghost" onClick={() => close({ cancelled: true })}>取消</button>
            <button className="btn primary" onClick={submit}>确定</button>
          </div>
        ) : (
          <div className="extension-actions">
            <button className="btn ghost" onClick={() => close({ cancelled: true })}>取消</button>
          </div>
        )}
      </div>
    </div>
  );
}
