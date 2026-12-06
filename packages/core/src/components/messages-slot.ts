/**
 * @file The `messages` chunk, on first use (ml-7qa.5 U4)
 * @module @maplibre-yaml/core/components/messages-slot
 *
 * @description
 * `<ml-map>` and the story shell word their cards and notices with the
 * `messages` chunk (components/messages.ts): {@link messagesNow} when it is
 * registered (always, under the npm root entry), else {@link loadMessages},
 * which downloads it once and registers it in its slot. A download that
 * fails resolves `undefined`: the caller shows the first-line bare card or
 * notice (first-line.ts), and the next problem asks again.
 */

import { extensionSlot, registerExtension, type MessagesExtension } from "../extension-slots.js";
import { getDecoder } from "../formats/decoders.js";

/** The catalogue, if it is registered. */
export function messagesNow(): MessagesExtension | undefined {
  return extensionSlot("messages");
}

/** The download in flight, shared by every caller. */
let pending: Promise<MessagesExtension | undefined> | null = null;

/** The catalogue, downloaded on first use; `undefined` when it can't be. Never rejects. */
export function loadMessages(): Promise<MessagesExtension | undefined> {
  const now = messagesNow();
  if (now) return Promise.resolve(now);
  pending ??= getDecoder("messages").then(
    (messages) => {
      registerExtension("messages", messages);
      pending = null;
      return messages;
    },
    () => {
      pending = null;
      return undefined;
    }
  );
  return pending;
}
