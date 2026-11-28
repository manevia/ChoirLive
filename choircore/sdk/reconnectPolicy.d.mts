export declare const MAX_RECONNECT_ATTEMPTS: 3;
export declare function recoveryDelayMs(completedAttempts: number): number | null;
export declare function retryableJoinError(error: unknown): boolean;
