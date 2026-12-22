import React, { Suspense } from "react";
import { outsideOf } from "@internal/test-utils/runInConditions.js";
import assert from "node:assert";
import test, { afterEach, describe } from "node:test";

import type { TypedDocumentNode } from "@apollo/client";
import { ApolloLink, gql } from "@apollo/client";
import { ApolloProvider, useQuery, useReadQuery } from "@apollo/client/react";
import { unwrapQueryRef } from "@apollo/client/react/internal";
import { createFulfilledPromise } from "@apollo/client/utilities/internal";
import { Observable } from "rxjs";
import { serializeOptions } from "./DataTransportAbstraction/transportedOptions.js";
import type { EventChain } from "./eventChain.js";
import type { ReadableStreamLinkEvent } from "./ReadableStreamLink.js";
import type { reviveTransportedQueryRef as Revive } from "./transportedQueryRef.js";

const bundled = await import("#bundled");
const { ApolloClient, InMemoryCache, DataTransportContext } = bundled;

describe(
  "reviving a queryRef with an event chain",
  { skip: outsideOf("browser") },
  async () => {
    // @ts-expect-error seems to have a wrong type?
    await import("global-jsdom/register");
    const { render, cleanup, act, screen } = await import(
      "@testing-library/react"
    );
    // (an assertion function from a dynamic import needs an explicit type)
    const revive: typeof Revive = bundled.reviveTransportedQueryRef;

    afterEach(cleanup);

    const QUERY: TypedDocumentNode<{ me: string }> = gql`
      query {
        me
      }
    `;
    const result = (me: string): ReadableStreamLinkEvent => ({
      type: "next",
      value: { data: { me } },
    });

    /** A chain in which all `events` have been received, followed by `rest`. */
    function received(
      events: ReadableStreamLinkEvent[],
      rest: EventChain = createFulfilledPromise(null)
    ): EventChain {
      return events.reduceRight<EventChain>(
        (next, event) =>
          createFulfilledPromise({ event: JSON.stringify(event), next }),
        rest
      );
    }

    function createQueryRef(eventChain: EventChain): any {
      return {
        $__apollo_queryRef: {
          options: serializeOptions({ query: QUERY }),
          queryKey: "1",
          eventChain,
        },
      };
    }

    function createClient() {
      const requests: ApolloLink.Operation[] = [];
      const client = new ApolloClient({
        cache: new InMemoryCache(),
        link: new ApolloLink((operation) => {
          requests.push(operation);
          return new Observable((observer) => {
            observer.next({ data: { me: "from network" } });
            observer.complete();
          });
        }),
      });
      return { client, requests };
    }

    test("received data is available synchronously", () => {
      const { client, requests } = createClient();
      const queryRef = createQueryRef(
        received([result("from server"), { type: "completed" }])
      );
      revive(queryRef, client);

      assert.deepStrictEqual(client.readQuery({ query: QUERY }), {
        me: "from server",
      });
      const { promise } = unwrapQueryRef(queryRef) as any;
      assert.equal(promise.status, "fulfilled");
      assert.deepStrictEqual(promise.value.data, { me: "from server" });
      assert.equal(requests.length, 0);
    });

    test("events that arrive later are read once they arrive", async () => {
      const { client, requests } = createClient();
      let resolve!: (value: Awaited<EventChain>) => void;
      const queryRef = createQueryRef(
        new Promise((r) => {
          resolve = r;
        })
      );
      revive(queryRef, client);
      const { promise } = unwrapQueryRef(queryRef) as any;
      assert.equal(promise.status, "pending");

      resolve(await received([result("from server"), { type: "completed" }]));
      assert.deepStrictEqual((await promise).data, { me: "from server" });
      assert.equal(requests.length, 0);
    });

    test("a received error restarts the query in the browser", async () => {
      const { client, requests } = createClient();
      const queryRef = createQueryRef(received([{ type: "error" }]));
      revive(queryRef, client);

      const { data } = await (unwrapQueryRef(queryRef) as any).promise;
      assert.deepStrictEqual(data, { me: "from network" });
      assert.equal(requests.length, 1);
    });

    test("a refetch goes to the network", async () => {
      const { client, requests } = createClient();
      const queryRef = createQueryRef(
        received([result("from server"), { type: "completed" }])
      );
      revive(queryRef, client);

      const { data } = await (unwrapQueryRef(queryRef) as any).refetch();
      assert.deepStrictEqual(data, { me: "from network" });
      assert.equal(requests.length, 1);
    });

    test("reads without suspending and without updating other components during render", async (t) => {
      const consoleError = t.mock.method(console, "error", () => {});
      const { client } = createClient();
      client.writeQuery({ query: QUERY, data: { me: "old" } });

      function Mounted() {
        return <p>mounted: {useQuery(QUERY).data?.me}</p>;
      }
      function Reader({ queryRef }: { queryRef: any }) {
        return <p>reader: {(useReadQuery(queryRef).data as any).me}</p>;
      }
      let fallbacks = 0;
      function Fallback() {
        fallbacks++;
        return null;
      }
      const transport = {
        useStaticValueRef: <T,>(current: T) => ({ current }),
      };
      const tree = (queryRef?: any) => (
        <ApolloProvider client={client}>
          <DataTransportContext.Provider value={transport}>
            <Mounted />
            <Suspense fallback={<Fallback />}>
              {queryRef && <Reader queryRef={queryRef} />}
            </Suspense>
          </DataTransportContext.Provider>
        </ApolloProvider>
      );

      const { rerender } = render(tree());
      screen.getByText("mounted: old");

      rerender(
        tree(createQueryRef(received([result("new"), { type: "completed" }])))
      );
      screen.getByText("reader: new");
      assert.equal(fallbacks, 0);

      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      screen.getByText("mounted: new");
      assert.deepStrictEqual(
        consoleError.mock.calls.map((call) => call.arguments),
        []
      );
    });
  }
);
