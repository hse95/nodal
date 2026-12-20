/** Anything that looks like an Anthropic or OpenRouter key, replaced before text is stored, shown or logged. */
export const redactKeys = (text: string): string => text.replace(/sk-(ant|or)-[A-Za-z0-9_-]{8,}/g, 'sk-$1-…');
