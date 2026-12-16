import mongoose, { type ClientSession } from "mongoose";

/**
 * Executes a multi-document workflow inside a MongoDB transaction when running on
 * a replica set (e.g. MongoDB Atlas), and gracefully executes with an explicit
 * compensating rollback handler when running on standalone local MongoDB.
 */
export async function runWithTransactionFallback<T>(
  work: (session: ClientSession | null) => Promise<T>,
  compensateOnFailure?: () => Promise<void>
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    // The MongoDB 7 driver wraps standalone write error code 20 and replaces
    // the server message; inspect the original error without weakening fallback.
    const original = (error as { originalError?: unknown } | null)?.originalError;
    const standaloneError = original instanceof Error ? original : error;
    const message = standaloneError instanceof Error ? standaloneError.message : "";
    const isStandaloneNoTx =
      message.includes("Transaction numbers are only allowed on a replica set") ||
      message.includes("does not support transactions");

    if (!isStandaloneNoTx) {
      throw error;
    }

    try {
      return await work(null);
    } catch (innerError) {
      if (compensateOnFailure) {
        await compensateOnFailure().catch(() => undefined);
      }
      throw innerError;
    }
  } finally {
    await session.endSession();
  }
}
