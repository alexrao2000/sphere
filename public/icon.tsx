import { icon } from './ui.ts';

export function Icon({ name, className }: { name: string; className?: string }) {
  return <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon(name) }} />;
}
