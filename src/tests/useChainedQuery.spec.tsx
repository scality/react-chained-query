import {
  render,
  screen,
  waitFor,
  waitForElementToBeRemoved,
} from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import React, { useEffect, useState } from 'react';
import { useChainedQuery } from '../useChainedQuery';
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
          // @ts-expect-error a function would leave a disabled query at the head of the queue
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
});
