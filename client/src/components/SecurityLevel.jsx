import { useEffect, useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { api } from '../api.js';
import { Dropdown } from './ui.jsx';
import { tr } from '../i18n.js';

/** The security levels someone may use in a project, and its default: { usable, default } (null until loaded). */
export function useSecurityLevels(projectKey) {
  const [d, setD] = useState(null);
  useEffect(() => {
    if (!projectKey) return undefined;
    let live = true;
    api.securityLevels(projectKey).then((x) => live && setD(x)).catch(() => live && setD({ usable: [], default: null }));
    return () => { live = false; };
  }, [projectKey]);
  return d;
}

/**
 * The lock on an issue: shows its security level, and lets people in other levels of the project move it. Hidden
 * when the project has no levels this person may use and the issue has none.
 */
export function SecurityLevelButton({ projectKey, value, onChange, disabled }) {
  const levels = useSecurityLevels(projectKey);
  if (!levels || (!value && !levels.usable.length)) return null;
  const label = value ? value.name : 'Not restricted';
  return (
    <Dropdown align="right" trigger={({ toggle }) => (
      <button type="button" className={`btn btn-subtle security-btn${value ? ' on' : ''}`} onClick={toggle} disabled={disabled}
        title={value ? tr("Only {0} sees this issue{1}", [value.name, value.description ? `: ${value.description}` : '']) : tr("Everyone who sees the project sees this issue")}
        aria-label={tr("Security level: {0}", [label])}>
        {value ? <Lock size={14} /> : <Unlock size={14} />} {value ? value.name : ''}
      </button>
    )}>
      <div className="menu-note muted small">{tr("Who sees this issue")}</div>
      <button data-close className={`menu-item${!value ? ' selected' : ''}`} onClick={() => onChange(null)}><Unlock size={15} /> {tr("Everyone in the project")}</button>
      {levels.usable.map((l) => (
        <button key={l.id} data-close className={`menu-item${value?.id === l.id ? ' selected' : ''}`} onClick={() => onChange({ id: l.id })} title={l.description}>
          <Lock size={15} /> {l.name}
        </button>
      ))}
    </Dropdown>
  );
}
