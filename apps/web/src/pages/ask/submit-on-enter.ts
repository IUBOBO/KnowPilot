import type { KeyboardEvent } from 'react';

export function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>, ready: boolean) {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
  event.preventDefault();
  if (ready && !event.repeat) event.currentTarget.form?.requestSubmit();
}
