/** Shown when the guessing limit refuses a school code (lib/schoolAccess.ts). Its own
 * module so the client-side CodeGate can import it without pulling in the DB. */
export const BLOCKED_MESSAGE =
  "Too many wrong codes have been tried from this network. Ask the league organiser to unblock you, or try again in an hour.";
