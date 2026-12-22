import type { ReadableStreamLinkEvent } from "./ReadableStreamLink.js";
import type { JsonString } from "@apollo/client-react-streaming/stream-utils";

/**
 * A stream of events as a chain of promises, `null` marks the end.
 *
 * Reading a `ReadableStream` is always asynchronous, even if all of its data has
 * already arrived. The value of a promise transported by React can be read
 * synchronously once it has been received.
 */
export type EventChain = Promise<{
  event: JsonString<ReadableStreamLinkEvent>;
  next: EventChain;
} | null>;

export function streamToEventChain(
  stream: ReadableStream<JsonString<ReadableStreamLinkEvent>>
): EventChain {
  const reader = stream.getReader();
  const readNext = async (): EventChain => {
    const { done, value } = await reader.read();
    return done ? null : { event: value, next: readNext() };
  };
  return readNext();
}

/**
 * Splits a chain into the events that can be read synchronously and a stream of
 * the events that are still outstanding.
 */
export function readEventChain(chain: EventChain): {
  receivedEvents: ReadableStreamLinkEvent[];
  stream: ReadableStream<ReadableStreamLinkEvent>;
} {
  const receivedEvents: ReadableStreamLinkEvent[] = [];
  let link = readIfFulfilled(chain);
  while (link) {
    receivedEvents.push(JSON.parse(link.event));
    chain = link.next;
    link = readIfFulfilled(chain);
  }

  const stream = new ReadableStream<ReadableStreamLinkEvent>({
    async pull(controller) {
      const link = await chain;
      if (link) {
        chain = link.next;
        controller.enqueue(JSON.parse(link.event));
      } else {
        controller.close();
      }
    },
  });

  return { receivedEvents, stream };
}

/**
 * Follows the same protocol as React's `use`: calling `then` makes React parse a
 * value that has been received, and the result is exposed as `status` and `value`.
 */
function readIfFulfilled<T>(
  promise: Promise<T> & { status?: string; value?: T }
): T | undefined {
  promise.then(
    () => {},
    () => {}
  );
  return promise.status === "fulfilled" ? promise.value : undefined;
}
