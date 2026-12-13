// The channel carries operation names only. Subscribers receive no identities, questions or source text.
import {channel} from 'node:diagnostics_channel';
export const answerOperations = channel('knowpilot.answer.operation');
export function countAnswerOperation(operation:'ledger.query'|'document.retrieve'|'document.read'|'round.checklist'){
  if(answerOperations.hasSubscribers)answerOperations.publish(operation);
}
