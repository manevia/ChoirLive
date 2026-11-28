// Shared, deterministic retry policy for unexpected rehearsal disconnects.
// Do not retry authorization or expired-invitation failures.
export const MAX_RECONNECT_ATTEMPTS = 3;
const PERMANENT = /unauthorized|expired|ended|not started|activation|capacity|room limit|invalid room|invalid display name|already joining/i;
export function recoveryDelayMs(completedAttempts){
 if(!Number.isInteger(completedAttempts)||completedAttempts<0)throw new RangeError('Invalid recovery attempt');
 return completedAttempts>=MAX_RECONNECT_ATTEMPTS?null:2000*(2**completedAttempts);
}
export function retryableJoinError(error){
 return !PERMANENT.test(String(error));
}
