import { act, renderHook } from '@testing-library/react';
import { UseMutationResult } from '@tanstack/react-query';
import { useMultiMutation } from '../useMultiMutation';

const mutationResult = (status: UseMutationResult['status']) =>
  ({ status }) as UseMutationResult;

describe('useMultiMutation', () => {
  it('should store each registered mutation under its key', () => {
    const { result } = renderHook(() => useMultiMutation(['a', 'b']));

    act(() => {
      result.current.handleMutationReady('a', mutationResult('idle'));
    });

    expect(result.current.mutations.a).toMatchObject({
      key: 'a',
      status: 'idle',
    });
    expect(result.current.isAllMutationsReady).toBe(false);
  });

  it('should be ready once every item registered its mutation', () => {
    const { result } = renderHook(() => useMultiMutation(['a', 'b']));

    act(() => {
      result.current.handleMutationReady('a', mutationResult('idle'));
      result.current.handleMutationReady('b', mutationResult('pending'));
    });

    expect(result.current.isAllMutationsReady).toBe(true);
  });

  it('should wait for the expected total rather than the item count', () => {
    const { result } = renderHook(() => useMultiMutation(['a'], 2));

    act(() => {
      result.current.handleMutationReady('a', mutationResult('idle'));
    });

    expect(result.current.isAllMutationsReady).toBe(false);
  });

  it('should be ready at once when there is nothing to wait for', () => {
    const { result } = renderHook(() => useMultiMutation([]));

    expect(result.current.isAllMutationsReady).toBe(true);
  });
});
