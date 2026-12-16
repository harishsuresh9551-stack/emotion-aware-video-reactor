import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Activity, X, type LucideIcon } from 'lucide-react'

export function IconButton({ icon: Icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return <button type="button" className={'icon-button ' + className} aria-label={label} title={label} {...props}><Icon size={17} strokeWidth={1.75} /></button>
}

export function PanelHeader({ icon: Icon, title, right }: { icon: LucideIcon; title: string; right?: ReactNode }) {
  return <div className="panel-header"><h2><Icon size={17} strokeWidth={1.8} />{title}</h2>{right}</div>
}

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Activity size={21} strokeWidth={2} /></span><span>SENTIENCE</span></div>
}

export function Badge({ children, tone = 'muted', dot = true }: { children: ReactNode; tone?: 'muted' | 'cyan' | 'violet' | 'red' | 'amber'; dot?: boolean }) {
  return <span className={'badge ' + tone}>{dot && <i />}{children}</span>
}

export function SheetHeading({ title, onClose }: { title: string; onClose: () => void }) {
  return <div className="sheet-header"><h2>{title}</h2><IconButton icon={X} label="Close dialog" onClick={onClose} /></div>
}

export function formatTime(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const minutes = Math.floor(safe / 60)
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' : '') +
    String(minutes % 60).padStart(2, '0') + ':' + String(safe % 60).padStart(2, '0')
}
