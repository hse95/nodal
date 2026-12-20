import { JSX } from 'solid-js';
/** The AI Assistant's mark: an original four-point sparkle with a small companion (drawn here, no icon set). */
export function Sparkle(props: { size?: number; class?: string }): JSX.Element {
  return <svg viewBox="0 0 24 24" class={'ico sparkle ' + (props.class ?? '')} width={props.size ?? 18} height={props.size ?? 18} aria-hidden="true">
    <path d="M10.5 3.5 12.2 8.8 17.5 10.5 12.2 12.2 10.5 17.5 8.8 12.2 3.5 10.5 8.8 8.8Z" />
    <path d="M18 15.2 18.7 17.3 20.8 18 18.7 18.7 18 20.8 17.3 18.7 15.2 18 17.3 17.3Z" />
  </svg>;
}
export const AI_TOOLTIP = 'AI Assistant: describe or photograph a model and the AI builds components for you.';
