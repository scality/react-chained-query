import {
  act,
  render,
  screen,
  waitFor,
  waitForElementToBeRemoved,
} from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { PropsWithChildren, useEffect, useState } from 'react';
import { ChainedQueryProvider, useChainedQuery } from '../useChainedQuery';
import { client, wrapper } from './testUtils';

const resolveAfter = (ms: number) => () =>
  new Promise((resolve) => setTimeout(() => resolve('data'), ms));

describe('useChainedQuery', () => {
  beforeEach(() => {
    client.clear();
  });
  it('should execute 2 queries one after the other one', async () => {
    //S
    const fn1 = jest.fn().mockImplementation(resolveAfter(500));
    const fn2 = jest.fn().mockImplementation(resolveAfter(500));
    const { result } = renderHook(
      () => {
        const queryResult1 = useChainedQuery({
          queryKey: ['test', 1],
          queryFn: fn1,
        });
        const queryResult2 = useChainedQuery({
          queryKey: ['test', 2],
          queryFn: fn2,
        });
        return { queryResult1, queryResult2 };
      },
      { wrapper },
    );

    //E
    await waitFor(() =>
      expect(result.current.queryResult1.isLoading).toBe(true),
    );

    //V
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledTimes(0);
    expect(result.current.queryResult2.status).toBe('pending');
    expect(result.current.queryResult2.fetchStatus).toBe('idle');

    //E
    await waitFor(() =>
      expect(result.current.queryResult1.status).toBe('success'),
    );
    await waitFor(() =>
      expect(result.current.queryResult2.isLoading).toBe(true),
    );
    await waitFor(() =>
      expect(result.current.queryResult2.status).toBe('success'),
    );

    //V
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledTimes(1);
  });

  it('should be able to execute a query when used mutliple times', async () => {
    //S
    const fn1 = jest.fn().mockImplementation(resolveAfter(500));
    const { result } = renderHook(
      () => {
        const queryResult1 = useChainedQuery({
          queryKey: ['test', 1],
          queryFn: fn1,
        });
        const queryResult2 = useChainedQuery({
          queryKey: ['test', 1],
          queryFn: fn1,
        });
        return { queryResult1, queryResult2 };
      },
      { wrapper },
    );
    //E
    await waitFor(() =>
      expect(result.current.queryResult1.isLoading).toBe(true),
    );
    //V
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(result.current.queryResult2.isLoading).toBe(true);
    //E + V
    await waitFor(() => {
      expect(result.current.queryResult1.status).toBe('success');
      expect(result.current.queryResult2.status).toBe('success');
    });
    expect(fn1).toHaveBeenCalledTimes(1);
  });

  it('should chain the 3rd query despite the second one is unmounted', async () => {
    //S
    const fn1 = jest.fn().mockImplementation(resolveAfter(1000));
    const fn2 = jest.fn().mockImplementation(resolveAfter(500));
    const fn3 = jest.fn().mockImplementation(resolveAfter(500));

    const Component1 = () => {
      const res = useChainedQuery({ queryKey: ['test', 1], queryFn: fn1 });
      return <p>component1 {res.status}</p>;
    };

    const Component2 = () => {
      const res = useChainedQuery({ queryKey: ['test', 2], queryFn: fn2 });
      return <p>component2 {res.status}</p>;
    };

    const Component3 = () => {
      const res = useChainedQuery({ queryKey: ['test', 3], queryFn: fn3 });
      return <p>component3 {res.status}</p>;
    };

    const Component = () => {
      const [mounted, setMounted] = useState(true);

      useEffect(() => {
        const timer = setTimeout(() => {
          setMounted(false);
        }, 400);
        return () => clearTimeout(timer);
      }, []);
      return (
        <>
          <Component1 />
          {mounted && <Component2 />}
          <Component3 />
        </>
      );
    };

    render(<Component />, { wrapper });

    //V
    await waitFor(() => expect(fn1).toHaveBeenCalledTimes(1));
    expect(fn2).toHaveBeenCalledTimes(0);
    expect(fn3).toHaveBeenCalledTimes(0);
    //E
    await waitForElementToBeRemoved(() => screen.getByText(/component2/));
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledTimes(0);
    await waitFor(() => expect(fn3).toHaveBeenCalledTimes(1));
  });

  it('should run every queued query when the provider re-renders while the first one settles', async () => {
    let resolveFirst: (value: string) => void = () => {};
    const fn1 = jest.fn(
      () => new Promise<string>((resolve) => (resolveFirst = resolve)),
    );
    const fn2 = jest.fn(() => Promise.resolve('second'));
    const fn3 = jest.fn(() => Promise.resolve('third'));
    const { rerender } = renderHook(
      () => {
        useChainedQuery({ queryKey: ['rerender', 1], queryFn: fn1 });
        useChainedQuery({ queryKey: ['rerender', 2], queryFn: fn2 });
        useChainedQuery({ queryKey: ['rerender', 3], queryFn: fn3 });
      },
      { wrapper },
    );
    await waitFor(() => expect(fn1).toHaveBeenCalledTimes(1));

    resolveFirst('first');
    // Re-render after the cache settled but before TanStack Query notifies the hooks, so the
    // provider and the settled hook both dequeue the first query.
    await Promise.resolve();
    await Promise.resolve();
    rerender();

    await waitFor(() => expect(fn3).toHaveBeenCalledTimes(1));
    expect(fn2).toHaveBeenCalledTimes(1);
  });

  it('should move on to the next query when the first one fails', async () => {
    const fn1 = jest.fn(() => Promise.reject(new Error('boom')));
    const fn2 = jest.fn(() => Promise.resolve('second'));
    const { result } = renderHook(
      () => ({
        first: useChainedQuery({ queryKey: ['failing', 1], queryFn: fn1 }),
        second: useChainedQuery({ queryKey: ['failing', 2], queryFn: fn2 }),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.first.status).toBe('error'));
    await waitFor(() => expect(result.current.second.status).toBe('success'));
    expect(fn2).toHaveBeenCalledTimes(1);
  });

  it('should move on to the next query when the first one does not re-render on settle', async () => {
    const fn1 = jest.fn(() => Promise.reject(new Error('boom')));
    const fn2 = jest.fn(() => Promise.resolve('second'));
    renderHook(
      () => {
        useChainedQuery({
          queryKey: ['silent', 1],
          queryFn: fn1,
          notifyOnChangeProps: ['data'],
        });
        useChainedQuery({ queryKey: ['silent', 2], queryFn: fn2 });
      },
      { wrapper },
    );

    await waitFor(() => expect(fn2).toHaveBeenCalledTimes(1));
  });

  it('should run a query that hashes its key with its own function', async () => {
    const fn1 = jest.fn(() => Promise.resolve('first'));
    const { result } = renderHook(
      () =>
        useChainedQuery({
          queryKey: ['custom-hash', 1],
          queryFn: fn1,
          queryKeyHashFn: (key) => `custom:${JSON.stringify(key)}`,
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(fn1).toHaveBeenCalledTimes(1);
  });

  it('should only accept a boolean enabled option', () => {
    renderHook(
      () =>
        useChainedQuery({
          queryKey: ['enabled-type', 1],
          queryFn: () => Promise.resolve('data'),
          // @ts-expect-error enabled only accepts a boolean
          enabled: () => false,
        }),
      { wrapper },
    );
  });

  it('should raise an error when using the hook outside the ChainedQueryProvider', () => {
    //S
    const fn1 = jest.fn().mockImplementation(resolveAfter(500));
    //E + V
    expect(() => {
      renderHook(() => {
        const res = useChainedQuery({ queryKey: ['test', 1], queryFn: fn1 });
        return { res };
      });
    }).toThrow('Cannot use useChainedQuery outside ChainedQueryProvider');
  });

  it('should return a successful query when the query is already resloved and successful', () => {
    //S
    client.setQueryData(['test', 1], 'hello');
    const fn1 = jest.fn().mockImplementation(resolveAfter(500));
    const { result } = renderHook(
      () => {
        const queryResult = useChainedQuery({
          queryKey: ['test', 1],
          queryFn: fn1,
        });
        return { queryResult };
      },
      { wrapper },
    );

    expect(result.current.queryResult.status).toBe('success');
  });
  it('should not run a disabled query', async () => {
    const fn1 = jest.fn(() => Promise.resolve('first'));
    const fn2 = jest.fn(() => Promise.resolve('second'));
    renderHook(
      () => {
        useChainedQuery({
          queryKey: ['disabled', 1],
          queryFn: fn1,
          enabled: false,
        });
        useChainedQuery({ queryKey: ['disabled', 2], queryFn: fn2 });
      },
      { wrapper },
    );

    await waitFor(() => expect(fn2).toHaveBeenCalledTimes(1));
    expect(fn1).not.toHaveBeenCalled();
  });

  it('should run a query once it becomes enabled', async () => {
    const fn1 = jest.fn(() => Promise.resolve('first'));
    const { result, rerender } = renderHook(
      ({ enabled }) =>
        useChainedQuery({ queryKey: ['enabling', 1], queryFn: fn1, enabled }),
      { wrapper, initialProps: { enabled: false } },
    );

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(fn1).toHaveBeenCalledTimes(1);
  });

  it('should refetch a query cached at mount when it is invalidated', async () => {
    client.setQueryData(['cached', 1], 'old');
    const fn1 = jest.fn(() => Promise.resolve('new'));
    const { result } = renderHook(
      () =>
        useChainedQuery({
          queryKey: ['cached', 1],
          queryFn: fn1,
          staleTime: Infinity,
        }),
      { wrapper },
    );
    expect(result.current.data).toBe('old');

    await client.invalidateQueries({ queryKey: ['cached', 1] });

    await waitFor(() => expect(result.current.data).toBe('new'));
    expect(fn1).toHaveBeenCalledTimes(1);
  });

  it('should move on to the next query when the first one is cancelled', async () => {
    const fn1 = jest.fn().mockImplementation(resolveAfter(500));
    const fn2 = jest.fn(() => Promise.resolve('second'));
    renderHook(
      () => {
        useChainedQuery({ queryKey: ['cancelled', 1], queryFn: fn1 });
        useChainedQuery({ queryKey: ['cancelled', 2], queryFn: fn2 });
      },
      { wrapper },
    );
    await waitFor(() => expect(fn1).toHaveBeenCalledTimes(1));

    await client.cancelQueries({ queryKey: ['cancelled', 1] });

    await waitFor(() => expect(fn2).toHaveBeenCalledTimes(1));
  });
  it('should share the running fetch with a same-key query that mounts during it', async () => {
    const fn1 = jest.fn().mockImplementation(resolveAfter(300));
    const Cell = () => {
      const { status } = useChainedQuery({
        queryKey: ['row', 1],
        queryFn: fn1,
      });
      return <span>{status}</span>;
    };
    const Row = () => {
      const [more, setMore] = useState(false);
      useEffect(() => {
        const timeout = setTimeout(() => setMore(true), 50);
        return () => clearTimeout(timeout);
      }, []);
      return (
        <>
          <Cell />
          {more && <Cell />}
        </>
      );
    };
    render(<Row />, { wrapper });

    await waitFor(() => expect(screen.getAllByText('success')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(fn1).toHaveBeenCalledTimes(1);
  });

  it('should move on to the next query when the first one is removed from the cache', async () => {
    const fn1 = jest.fn().mockImplementation(resolveAfter(300));
    const fn2 = jest.fn(() => Promise.resolve('second'));
    renderHook(
      () => {
        useChainedQuery({ queryKey: ['removed', 1], queryFn: fn1 });
        useChainedQuery({ queryKey: ['removed', 2], queryFn: fn2 });
      },
      { wrapper },
    );
    await waitFor(() => expect(fn1).toHaveBeenCalledTimes(1));

    act(() => client.removeQueries({ queryKey: ['removed', 1] }));

    await waitFor(() => expect(fn2).toHaveBeenCalledTimes(1));
  });

  it('should run queries one after the other with a client-wide key hash function', async () => {
    const hashingClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          queryKeyHashFn: (key) => `custom:${JSON.stringify(key)}`,
        },
      },
    });
    const hashingWrapper = ({ children }: PropsWithChildren<{}>) => (
      <QueryClientProvider client={hashingClient}>
        <ChainedQueryProvider>{children}</ChainedQueryProvider>
      </QueryClientProvider>
    );
    const fn1 = jest.fn().mockImplementation(resolveAfter(300));
    const fn2 = jest.fn(() => Promise.resolve('second'));
    renderHook(
      () => {
        useChainedQuery({ queryKey: ['client-hash', 1], queryFn: fn1 });
        useChainedQuery({ queryKey: ['client-hash', 2], queryFn: fn2 });
      },
      { wrapper: hashingWrapper },
    );
    await waitFor(() => expect(fn1).toHaveBeenCalledTimes(1));

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fn2).not.toHaveBeenCalled();
    await waitFor(() => expect(fn2).toHaveBeenCalledTimes(1));
  });

  it('should retry a query cached as an error when its turn comes', async () => {
    const fn1 = jest
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue('data');
    await client.prefetchQuery({ queryKey: ['cached-error', 1], queryFn: fn1 });
    const { result } = renderHook(
      () => useChainedQuery({ queryKey: ['cached-error', 1], queryFn: fn1 }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.data).toBe('data'));
    expect(fn1).toHaveBeenCalledTimes(2);
  });

  it('should refresh stale cached data when its turn comes', async () => {
    client.setQueryData(['cached-stale', 1], 'old');
    const fn1 = jest.fn(() => Promise.resolve('new'));
    const { result } = renderHook(
      () => useChainedQuery({ queryKey: ['cached-stale', 1], queryFn: fn1 }),
      { wrapper },
    );
    expect(result.current.data).toBe('old');

    await waitFor(() => expect(result.current.data).toBe('new'));
  });

  it('should make a query enabled later wait for the running one', async () => {
    const fn1 = jest.fn().mockImplementation(resolveAfter(300));
    const fn2 = jest.fn(() => Promise.resolve('second'));
    const { rerender } = renderHook(
      ({ enabled }) => {
        useChainedQuery({ queryKey: ['late', 1], queryFn: fn1 });
        useChainedQuery({ queryKey: ['late', 2], queryFn: fn2, enabled });
      },
      { wrapper, initialProps: { enabled: false } },
    );
    await waitFor(() => expect(fn1).toHaveBeenCalledTimes(1));

    rerender({ enabled: true });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fn2).not.toHaveBeenCalled();
    await waitFor(() => expect(fn2).toHaveBeenCalledTimes(1));
  });
});
