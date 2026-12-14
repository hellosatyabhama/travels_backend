import { allowedCategoryActions, capacityRangeProblem, completenessProblems, nextCategoryStatus, seatingFitsCategory } from './category-rules';

describe('vehicle category rules', () => {
  it('validates capacity ranges at the MVP boundaries (driver excluded)', () => {
    expect(capacityRangeProblem({ min: 1, max: 1 })).toBeNull(); // Bike / Scooty: one passenger besides the rider
    expect(capacityRangeProblem({ min: null, max: 4 })).toBeNull();
    expect(capacityRangeProblem({ min: 4, max: 16 })).toBeNull();
    expect(capacityRangeProblem({ min: 13, max: 16 })).toBeNull();
    expect(capacityRangeProblem({ min: null, max: 0 })).toBe('OUT_OF_MVP_RANGE');
    expect(capacityRangeProblem({ min: null, max: 17 })).toBe('OUT_OF_MVP_RANGE');
    expect(capacityRangeProblem({ min: 0, max: 8 })).toBe('OUT_OF_MVP_RANGE');
    expect(capacityRangeProblem({ min: 9, max: 8 })).toBe('MIN_ABOVE_MAX');
  });

  it('checks a vehicle seating count against a category range (contract for vehicle registration)', () => {
    const suv = { min: 6, max: 7 };
    expect([5, 6, 7, 8].map((n) => seatingFitsCategory(n, suv))).toEqual([false, true, true, false]);
    expect(seatingFitsCategory(4, { min: null, max: 4 })).toBe(true);
    expect(seatingFitsCategory(0, { min: null, max: 4 })).toBe(false);
    expect([0, 1, 2].map((n) => seatingFitsCategory(n, { min: 1, max: 1 }))).toEqual([false, true, false]);
    expect(seatingFitsCategory(5.5, { min: null, max: 8 })).toBe(false);
  });

  it('moves categories only between draft, active and inactive, and never deletes', () => {
    expect(nextCategoryStatus('activate', 'draft')).toBe('active');
    expect(nextCategoryStatus('activate', 'inactive')).toBe('active');
    expect(nextCategoryStatus('activate', 'active')).toBeNull();
    expect(nextCategoryStatus('deactivate', 'active')).toBe('inactive');
    expect(nextCategoryStatus('deactivate', 'draft')).toBe('inactive');
    expect(nextCategoryStatus('deactivate', 'inactive')).toBeNull();
    expect(allowedCategoryActions('draft')).toEqual(['activate', 'deactivate']);
    expect(allowedCategoryActions('active')).toEqual(['deactivate']);
  });

  it('gates activation on a real class and a name only; zero luggage and no air conditioning are fine', () => {
    expect(completenessProblems({ vehicleClass: 'other', name: 'x' })).toHaveLength(1);
    expect(completenessProblems({ vehicleClass: 'scooter', name: 'Scooty' })).toEqual([]);
    expect(completenessProblems({ vehicleClass: 'suv', name: ' ' })).toHaveLength(1);
  });
});
