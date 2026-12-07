import {
  DefaultError,
  Query,
  QueryKey,
  useQuery,
  useQueryClient,
  UseQueryOptions,
} from '@tanstack/react-query';
import React, {
  createContext,
  PropsWithChildren,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { v4 as uuidv4 } from 'uuid';

type QueryQueueItem = {
  queryHash: string;
  uniqueQueryId: string;
  enableQuery: () => void;
};

const ChainedQueryContext = createContext<{
  push: (queryQueueItem: QueryQueueItem) => void;
  unqueueItem: (uniqueQueryId: string) => void;
} | null>(null);

export function ChainedQueryProvider({ children }: PropsWithChildren<{}>) {
  const [queryQueue, setQueryQueue] = useState<QueryQueueItem[]>([]);

  const push = (queryQueueItem: QueryQueueItem) => {
    setQueryQueue((queries) => [...queries, queryQueueItem]);
  };

  // Returns the same array when the item is already gone, so a settled query does not
  // re-render the provider on each later cache update.
  const unqueueItem = (uniqueIdentifier: string) => {
    setQueryQueue((queries) =>
      queries.some((query) => query.uniqueQueryId === uniqueIdentifier)
        ? queries.filter((query) => query.uniqueQueryId !== uniqueIdentifier)
        : queries,
    );
  };

  // Items sharing the head's key, including those queued while it fetches, are enabled with it
  // so TanStack Query runs one fetch for all of them. Enabled after that fetch settled, each
  // would refetch the already-stale data.
  const headGroup = queryQueue.filter(
    (query) => query.queryHash === queryQueue[0].queryHash,
  );
  useEffect(() => {
    headGroup.forEach((query) => query.enableQuery());
  }, [headGroup.map((query) => query.uniqueQueryId).join(',')]);

  return (
    <ChainedQueryContext.Provider value={{ unqueueItem, push }}>
      {children}
    </ChainedQueryContext.Provider>
  );
}

export function useChainedQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: Omit<
    UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
    'enabled'
  > & { enabled?: boolean },
) {
  const context = useContext(ChainedQueryContext);
  if (context === null) {
    throw new Error('Cannot use useChainedQuery outside ChainedQueryProvider');
  }
  const queryClient = useQueryClient();
  const queryCache = queryClient.getQueryCache();
  const { queryHash } = queryClient.defaultQueryOptions(options);
  const callerEnabled = options.enabled ?? true;

  const [turnHash, setTurnHash] = useState<string | null>(null);
  const hadTurn = turnHash === queryHash;
  // Read by the queueing effect without being one of its dependencies: getting the turn must
  // not re-run it, or its cleanup would drop the query from the queue while it fetches.
  const hadTurnRef = useRef(hadTurn);
  hadTurnRef.current = hadTurn;
  const queueIdRef = useRef('');

  const result = useQuery({
    ...options,
    enabled: callerEnabled && hadTurn,
  });

  useEffect(() => {
    if (!callerEnabled || hadTurnRef.current) {
      return;
    }
    const uniqueQueryId = uuidv4();
    queueIdRef.current = uniqueQueryId;
    context.push({
      queryHash,
      uniqueQueryId,
      enableQuery: () => setTurnHash(queryHash),
    });
    return () => context.unqueueItem(uniqueQueryId);
  }, [queryHash, callerEnabled]);

  // Listens to the cache because `notifyOnChangeProps` can keep a settle from re-rendering this hook.
  useEffect(() => {
    if (!hadTurn || !callerEnabled) {
      return;
    }
    const leaveQueueIfIdle = (query?: Query) => {
      if (!query || query.state.fetchStatus === 'idle') {
        context.unqueueItem(queueIdRef.current);
      }
    };
    leaveQueueIfIdle(queryCache.get(queryHash));
    return queryCache.subscribe((event) => {
      if (event.query.queryHash !== queryHash) {
        return;
      }
      if (event.type === 'removed') {
        leaveQueueIfIdle();
      } else if (event.type === 'updated') {
        leaveQueueIfIdle(event.query);
      }
    });
  }, [hadTurn, callerEnabled, queryHash]);

  return result;
}
