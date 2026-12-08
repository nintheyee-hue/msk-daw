import { Icon } from './icons';

/** Shared view-fit action beside a timeline overview, matching the Pitch Editor's icon. */
export function FitViewButton(props: { title: string; onClick: (el: HTMLButtonElement) => void }) {
  return <button type="button" class="iconbtn fitview" title={props.title} aria-label={props.title}
    onClick={e => props.onClick(e.currentTarget)}>
    <Icon d="M10.5 6a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z M14 14l5 5 M3 7V3h4 M17 3h4v4" size={14} />
  </button>;
}
