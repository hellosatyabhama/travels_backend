import { paginate } from './pagination.util';

describe('Pagination utility', () => {
  it('calculates pagination metadata', () => {
    const result = paginate([1, 2], 10, 1, 2);

    expect(result.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 10,
      totalPages: 5,
      hasNextPage: true,
      hasPreviousPage: false,
    });
  });

  it('handles empty results', () => {
    const result = paginate([], 0, 1, 20);

    expect(result.pagination.totalPages).toBe(0);
    expect(result.pagination.hasNextPage).toBe(false);
  });

  it('handles the last page', () => {
    const result = paginate([9, 10], 10, 5, 2);

    expect(result.pagination.hasNextPage).toBe(false);
    expect(result.pagination.hasPreviousPage).toBe(true);
  });
});
