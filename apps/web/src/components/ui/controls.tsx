import type { ComponentPropsWithRef, ReactElement, ReactNode, Ref } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Link } from 'react-router-dom';

type IconName = 'task' | 'activity' | 'more' | 'down' | 'left' | 'right' | 'expand' | 'close' | 'copy' | 'save' | 'check' | 'menu' | 'upload' | 'plus' | 'refresh';
const paths: Record<IconName, string> = {
  task:'M9 5h11M9 12h11M9 19h11M3 5h.01M3 12h.01M3 19h.01', activity:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  more: 'M5 12h.01M12 12h.01M19 12h.01', down: 'm6 9 6 6 6-6', left: 'm15 6-6 6 6 6', right: 'm9 6 6 6-6 6',
  expand: 'M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5', close: 'm6 6 12 12M6 18 18 6',
  copy: 'M9 9h12v12H9zM15 9V3H3v12h6', save: 'M5 3h14v18l-7-4-7 4z', check: 'm5 12 4 4L19 6',
  menu: 'M4 6h16M4 12h16M4 18h16', upload: 'M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6', plus: 'M12 5v14M5 12h14',
  refresh: 'M20 7v5h-5M4 17v-5h5M5.5 8a7 7 0 0 1 11.6-3L20 8M4 16l2.9 3a7 7 0 0 0 11.6-3',
};
export function UiIcon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 4 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
type ButtonProps = ComponentPropsWithRef<'button'> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'normal' | 'small' | 'icon'; loading?: boolean };
export function Button({ variant = 'secondary', size = 'normal', loading = false, className = '', children, disabled, type = 'button', ...props }: ButtonProps) {
  return <button {...props} type={type} className={`ui-button ui-${variant} ui-${size} ${className}`} disabled={disabled || loading} aria-busy={loading || undefined}>{loading && <span className="ui-spinner" aria-hidden="true" />}{children}</button>;
}
export function Hint({ label, children }: { label: string; children: ReactElement }) {
  return <Tooltip.Provider delayDuration={350}><Tooltip.Root><Tooltip.Trigger asChild>{children}</Tooltip.Trigger><Tooltip.Portal><Tooltip.Content className="ui-tooltip" sideOffset={7}>{label}<Tooltip.Arrow /></Tooltip.Content></Tooltip.Portal></Tooltip.Root></Tooltip.Provider>;
}
export function IconButton({ label, icon, ...props }: Omit<ButtonProps, 'children'> & { label: string; icon: IconName }) {
  return <Hint label={label}><Button {...props} size="icon" aria-label={label}><UiIcon name={icon} /></Button></Hint>;
}
export interface MenuAction { label: string; onSelect?: () => void; href?: string; disabled?: boolean; danger?: boolean; icon?: ReactNode }
interface ActionMenuProps {
  items: readonly (MenuAction | null)[];
  label?: string;
  ariaLabel?: string;
  compact?: boolean;
  className?: string;
  trigger?: ReactNode;
  buttonRef?: Ref<HTMLButtonElement>;
  onOpenChange?: (open: boolean)=>void;
}
export function ActionMenu({ items, label = '更多', ariaLabel, compact = false, className = '', trigger, buttonRef, onOpenChange }: ActionMenuProps) {
  return <DropdownMenu.Root modal={false} {...(onOpenChange?{onOpenChange}:{})}><DropdownMenu.Trigger asChild><Button ref={buttonRef} className={className} size={compact ? 'icon' : 'normal'} aria-label={ariaLabel ?? label}>{trigger ?? <>{compact ? <UiIcon name="more" /> : <>{label}<UiIcon name="down" size={14} /></>}</>}</Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content data-ui-menu className="ui-action-menu" align="end" sideOffset={7} collisionPadding={12}>
    {items.map((item, index) => item === null ? <DropdownMenu.Separator className="ui-menu-separator" key={`separator-${index}`} /> : <DropdownMenu.Item key={item.label} className={`ui-menu-item${item.danger ? ' is-danger' : ''}`} disabled={item.disabled} onSelect={item.href ? undefined : item.onSelect} asChild={!!item.href && !item.disabled}>{item.href && !item.disabled ? <Link to={item.href}>{item.icon}{item.label}</Link> : <>{item.icon}{item.label}</>}</DropdownMenu.Item>)}
  </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>;
}
