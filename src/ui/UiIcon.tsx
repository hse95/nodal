import { JSX } from 'solid-js';

/**
 * Icons of the interface itself (top bar, 3D view, panels), drawn here on a 24 x 24 grid with one line weight.
 * Class "s" is a filled part. Icons of components are in icons.ts.
 */
const U = {
  // Layout of the window: the shaded part is the canvas, the open part the 3D view.
  split: '<rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M12 5v14" />',
  stack: '<rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3 12h18" />',
  swap: '<path d="M4 9h15M15.5 5.5 19 9l-3.5 3.5" /><path d="M20 15H5M8.5 11.5 5 15l3.5 3.5" />',
  canvas: '<rect x="3" y="5" width="18" height="14" rx="2.5" /><rect x="6.2" y="8.4" width="4.4" height="3" rx=".8" class="s" /><rect x="13.4" y="12.6" width="4.4" height="3" rx=".8" class="s" /><path d="M10.6 9.9h1.2c.8 0 .6 4.2 1.6 4.2" />',
  view: '<rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M12 8.2 15.6 10v4L12 15.8 8.4 14v-4zM8.4 10l3.6 1.8 3.6-1.8M12 11.8v4" />',
  sun: '<circle cx="12" cy="12" r="3.8" /><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" />',
  moon: '<path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7z" />',
  smaller: '<path d="M4 18 8.6 7h.8L14 18M5.6 14.4h6.8" /><path d="M16.5 12.5h5" />',
  larger: '<path d="M3 18.5 8.6 5h.8L15 18.5M5 14.2h8" /><path d="M16.5 12h5M19 9.5v5" />',
  search: '<circle cx="10.8" cy="10.8" r="6.3" /><path d="m15.5 15.5 4.7 4.7" />',
  up: '<path d="m6 14.5 6-6 6 6" />', down: '<path d="m6 9.5 6 6 6-6" />',
  hide: '<path d="m6 6 6 6-6 6M13 6l6 6-6 6" />',
  // 3D view
  fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" /><rect x="8.5" y="9.5" width="7" height="5" rx="1" class="s" />',
  auto: '<path d="M5 12a7 7 0 0 1 12.2-4.7L19 9M19 4.5V9h-4.5" /><path d="M19 12a7 7 0 0 1-12.2 4.7L5 15M5 19.5V15h4.5" />',
  options: '<path d="M4 7h8M17 7h3M4 17h3M12 17h8" /><circle cx="14.5" cy="7" r="2.3" /><circle cx="9.5" cy="17" r="2.3" />',
  deformed: '<path d="M4 4v16" /><path d="M4 8.5c7.5 0 13.5 3 17 9.5" /><path d="M13 7.5h8" stroke-dasharray="1.6 3.1" />',
  loads: '<path d="M3 4h18M3 20h18M5 4v12M3 14l2 2 2-2M12 4v12M10 14l2 2 2-2M19 4v12M17 14l2 2 2-2" />',
  reactions: '<path d="M3 5h18M5.5 20V9.5M2.9 12.1l2.6-2.6 2.6 2.6M18.5 20V9.5M15.9 12.1l2.6-2.6 2.6 2.6" />',
  values: '<path d="M3.5 9.2 6.5 7v10" /><circle cx="10.8" cy="16.6" r="1.2" class="s" /><path d="M14.4 9.4A2.7 2.7 0 0 1 19.8 9.8c0 2.4-5.4 3.8-5.4 7.2h5.8" />',
  nodes: '<path d="M3.5 20.5 9.5 13l11.5 3.5" /><circle cx="9.5" cy="13" r="2.8" class="s" /><path d="M14.5 5.6 17 3.8v6.7" />',
  sections: '<path d="M5.5 4.5h13v3.2h-4.6v8.6h4.6v3.2h-13v-3.2h4.6V7.7H5.5z" />',
  play: '<path d="M7.5 5.2v13.6l11-6.8z" />', pause: '<path d="M8 5v14M16 5v14" stroke-width="2.6" />',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="m4 16.5 4.6-4.6 3.4 3.4 3-3 5 5" /><circle cx="15.6" cy="9.2" r="1.3" class="s" />',
  drawing: '<path d="M5.2 16.2C5.2 10 8 7.6 12 7.6s6.8 2.4 6.8 8.6M4.5 5.8h15" /><rect x="10" y="3.8" width="4" height="4" rx=".6" class="s" /><rect x="3.2" y="16.2" width="4" height="4" rx=".6" class="s" /><rect x="16.8" y="16.2" width="4" height="4" rx=".6" class="s" />',
  record: '<rect x="3" y="6.5" width="12.5" height="11" rx="2" /><path d="m15.5 11 5.5-3.2v8.4L15.5 13" />',
  box: '<path d="M12 3.5 19.5 7.6v8.8L12 20.5l-7.5-4.1V7.6zM4.5 7.6 12 11.8l7.5-4.2M12 11.8v8.7" />',
  check: '<path d="m5 12.5 4.6 4.6L19.5 7" stroke-width="2.2" />',
  templates: '<path d="M4 15.5h16M4 15.5l-1.6 3.2h3.2zM20 15.5l-1.6 3.2h3.2z" /><path d="M6.5 5.5v6.8M4.6 10.4l1.9 1.9 1.9-1.9M12 5.5v6.8M10.1 10.4l1.9 1.9 1.9-1.9M17.5 5.5v6.8M15.6 10.4l1.9 1.9 1.9-1.9" />',
  // Phone interface
  undo: '<path d="M8.5 5 4.5 9l4 4" /><path d="M4.5 9H14a5.5 5.5 0 0 1 0 11h-3" />', redo: '<path d="m15.5 5 4 4-4 4" /><path d="M19.5 9H10a5.5 5.5 0 0 0 0 11h3" />',
  graph: '<rect x="2.5" y="4.5" width="7" height="5.5" rx="1.6" /><rect x="14.5" y="14" width="7" height="5.5" rx="1.6" /><path d="M9.5 7.25c5.5 0-.5 9.5 5 9.5" />',
  plus: '<path d="M12 5v14M5 12h14" />', close: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />', back: '<path d="m14.5 5.5-6.5 6.5 6.5 6.5" />', next: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5" />',
  more: '<circle cx="5.5" cy="12" r="1.7" class="s" /><circle cx="12" cy="12" r="1.7" class="s" /><circle cx="18.5" cy="12" r="1.7" class="s" />',
  share: '<path d="M12 14.5V3.8M8.3 7.3 12 3.6l3.7 3.7" /><path d="M8.5 10.5H6.8a1.8 1.8 0 0 0-1.8 1.8v6.4a1.8 1.8 0 0 0 1.8 1.8h10.4a1.8 1.8 0 0 0 1.8-1.8v-6.4a1.8 1.8 0 0 0-1.8-1.8h-1.7" />',
  addhome: '<rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.3v7.4M8.3 12h7.4" />', trash: '<path d="M5 7h14M9.5 7V4.8h5V7M7 7l.8 12.2h8.4L17 7M10.3 10.5v5.4M13.7 10.5v5.4" />',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6.3a1.8 1.8 0 0 0-1.8-1.8H6.3a1.8 1.8 0 0 0-1.8 1.8v7.4a1.8 1.8 0 0 0 1.8 1.8h2.2" />',
  folder: '<path d="M3.5 7.3a1.8 1.8 0 0 1 1.8-1.8h3.9l2 2.3h7.5a1.8 1.8 0 0 1 1.8 1.8v7.6a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8z" />',
  save: '<path d="M12 4v10.5M8.2 11l3.8 3.8L15.8 11M5 19.5h14" />', page: '<path d="M6.5 3.5h7l4 4v13h-11zM13.5 3.5v4h4" />', ruler: '<path d="M3.5 15 15 3.5l5.5 5.5L9 20.5zM7 11.5l2 2M10 8.5l2.6 2.6M13 5.5l2 2" />',
  text: '<path d="M4 18 8.6 7h.8L14 18M5.6 14.4h6.8" /><path d="M20 12.2V18M20 15.2a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0z" />', help: '<circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2.9-1.2 1.8M12 16.6v.1" />',
  shield: '<path d="M12 3.5 19 6v5.5c0 4.4-3 7.4-7 9-4-1.6-7-4.6-7-9V6z" /><path d="m8.8 12 2.3 2.3 4.2-4.6" />', info: '<circle cx="12" cy="12" r="8.5" /><path d="M12 11.2v5.2" /><circle cx="12" cy="7.9" r="1.2" class="s" />', edit: '<path d="m5 19 .9-3.9L16.2 4.8l3 3L8.9 18.1zM14 7l3 3" />',
  camera: '<path d="M4 8.3A1.8 1.8 0 0 1 5.8 6.5h2l1.4-2h5.6l1.4 2h2A1.8 1.8 0 0 1 20 8.3v9a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 17.3z" /><circle cx="12" cy="12.6" r="3.6" />', wire: '<circle cx="5" cy="17" r="2" /><circle cx="19" cy="7" r="2" /><path d="M7 17c7 0 3-10 10-10" />', unlink: '<path d="M5 17a2 2 0 1 0 0 .1M19 7a2 2 0 1 0 0 .1M7 17c2.6 0 3.6-1.3 4.2-3M12.9 9.8C13.5 8.2 14.6 7 17 7M9 8l6 8" />',
  examples: '<path d="M3 18h18M3 18l5-10h8l5 10M8 8l4 10 4-10" />',
};
export type UiName = keyof typeof U;

export function UiIcon(props: { name: UiName; size?: number }): JSX.Element {
  return <svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true" style={props.size ? { width: props.size + 'px', height: props.size + 'px' } : undefined} innerHTML={U[props.name]} />;
}
