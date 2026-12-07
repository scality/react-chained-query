import {
  DefaultError,
  hashKey,
  QueryKey,
  QueryState,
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

const toQueueStatus = (
  state: Pick<QueryState, 'status' | 'fetchStatus'> | undefined,
) => {
  if (!state) {
    return 'none';
  }
  if (state.status === 'pending') {
    return state.fetchStatus === 'idle' ? 'waiting' : 'fetching';
  }
  return state.status;
};

type QueryQueueItem = {
  queryHash: string;
  uniqueQueryId: string;
  enableQuery: () => void;
};

const ChainedQueryContext = createContext<{
  queryQueue: QueryQueueItem[];
  push: (queryQueueItem: QueryQueueItem) => void;
  unqueueItem: (uniqueQueryId: string) => void;
} | null>(null);

export function ChainedQueryProvider({ children }: PropsWithChildren<{}>) {
  const [queryQueue, setQueryQueue] = useState<QueryQueueItem[]>([]);
  const queryClient = useQueryClient();

  const push = (queryQueueItem: QueryQueueItem) => {
    setQueryQueue((queries) => {
      return [...queries, queryQueueItem];
    });
  };

  const unqueueItem = (uniqueIdentifier: string) => {
    setQueryQueue((queries) =>
      queries.filter((query) => query.uniqueQueryId !== uniqueIdentifier),
    );
  };

  const firstQueryStatus =
    queryQueue.length > 0
      ? toQueueStatus(
          queryClient.getQueryCache().get(queryQueue[0].queryHash)?.state,
        )
      : 'none';

  useEffect(() => {
    if (queryQueue.length > 0) {
      if (firstQueryStatus === 'waiting') {
        queryQueue[0].enableQuery();
      } else if (
        firstQueryStatus === 'success' ||
        firstQueryStatus === 'error' ||
        firstQueryStatus === 'none'
      ) {
        unqueueItem(queryQueue[0].uniqueQueryId);
      }
    }
  }, [queryQueue.map((q) => q.uniqueQueryId).join(','), firstQueryStatus]);

  return (
    <ChainedQueryContext.Provider value={{ queryQueue, unqueueItem, push }}>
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
  const [isQueryEnabled, setIsQueryEnabled] = useState(false);
  const uniqueIdRef = useRef<string>(uuidv4());
  const result = useQuery({
    ...options,
    enabled: options.enabled
      ? isQueryEnabled && options.enabled
      : isQueryEnabled,
  });
  const queryClient = useQueryClient();
  const queryCache = queryClient.getQueryCache();

  const queryHash = (options.queryKeyHashFn ?? hashKey)(options.queryKey);

  // Subscribes to the cache because `notifyOnChangeProps` can skip this hook's re-render on settle.
  // Removes by id, never as the queue head: the provider may already have dequeued this query.
  useEffect(
    () =>
      queryCache.subscribe((event) => {
        if (
          event.type === 'updated' &&
          event.query.queryHash === queryHash &&
          (event.action.type === 'success' || event.action.type === 'error')
        ) {
          context.unqueueItem(uniqueIdRef.current);
        }
      }),
    [queryHash],
  );

  useEffect(() => {
    const query = queryCache.get(queryHash);
    if (query?.state.status === 'success' || query?.state.status === 'error') {
      return;
    }
    context.push({
      queryHash,
      uniqueQueryId: uniqueIdRef.current,
      enableQuery: () => setIsQueryEnabled(true),
    });
    return () => {
      context.unqueueItem(uniqueIdRef.current);
    };
  }, []);

  return result;
}
