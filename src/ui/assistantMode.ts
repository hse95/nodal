/** Lets other parts of the app (the tour) open the assistant with a given engine and with its settings shown. */
import { createSignal } from 'solid-js';
export const [assistantAsk, askAssistant] = createSignal<{ engine: 'connect' | 'claude' | 'nano'; settings: boolean } | null>(null);
